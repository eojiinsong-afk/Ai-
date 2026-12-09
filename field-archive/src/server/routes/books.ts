/** 책 창구: 목록·만들기·고치기·지우기·사진 올리기·다시 분석 */
import type { FastifyInstance } from 'fastify';
import { createBook, deleteBook, findBook, getBook, listBooks, updateBook, type BookPatch } from '../db/repo/books';
import { countByStatus, listPhotosInBook, markAnalysisPending } from '../db/repo/photos';
import { ingestPhoto } from '../ingest/ingest-photo';
import { detectCategory, parseFolderName } from '../ingest/folder-name';
import { listCaptionPairs, repairBook } from '../pairing/apply';
import { retryFailed } from '../queue/retry';
import type { Domain } from '../vocab/vocabulary';
import { type AppContext, notFound, UserError } from './context';

interface CreateBody {
  /** 끌어다 놓은 폴더 이름 (책 이름·연월·분야를 여기서 읽음) */
  folderName?: string;
  title?: string;
  visitYm?: string | null;
  category?: Domain;
}

export function bookRoutes(app: FastifyInstance, ctx: AppContext) {
  const { db, bus, queue, config } = ctx;
  const mustBook = (id: string) => {
    const b = getBook(db, id);
    if (!b) throw notFound('책');
    return b;
  };

  app.get('/api/books', async () => ({ books: listBooks(db) }));

  /**
   * 책 만들기. 같은 이름·연월의 책이 이미 있으면 그 책을 돌려준다 (폴더를 다시 끌어다 놓은 경우).
   */
  app.post<{ Body: CreateBody }>('/api/books', async (req) => {
    const body = req.body ?? {};
    let title = body.title?.trim() ?? '';
    let visitYm = body.visitYm ?? null;
    let category = body.category ?? null;
    if (body.folderName) {
      const parsed = parseFolderName(body.folderName);
      title ||= parsed.title;
      visitYm ??= parsed.visitYm;
      category ??= parsed.category;
    }
    if (!title) throw new UserError('책 이름을 입력해 주세요');
    category ??= detectCategory(title) ?? '건축';
    const existing = findBook(db, title, visitYm);
    if (existing) return { book: existing, created: false };
    const book = createBook(db, { title, visitYm, category });
    bus.emit({ type: 'books-changed' });
    return { book, created: true };
  });

  app.get<{ Params: { id: string } }>('/api/books/:id', async (req) => {
    const book = mustBook(req.params.id);
    const photos = listPhotosInBook(db, book.id);
    return {
      book,
      photos,
      counts: countByStatus(db, book.id),
      editedCount: photos.filter((p) => p.edited).length,
      pairs: listCaptionPairs(db, book.id).map((p) => ({ artworkId: p.artwork.id, captionId: p.caption.id, summary: p.summary, manual: p.manual })),
    };
  });

  app.patch<{ Params: { id: string }; Body: BookPatch }>('/api/books/:id', async (req) => {
    mustBook(req.params.id);
    const b = req.body ?? {};
    const patch: BookPatch = {};
    for (const k of ['title', 'visitYm', 'category', 'description', 'coverPhotoId'] as const) {
      if (k in b) (patch as Record<string, unknown>)[k] = b[k];
    }
    if ('locationAddress' in b) patch.locationAddress = cleanAddress(b.locationAddress);
    const book = updateBook(db, req.params.id, patch);
    bus.emit({ type: 'books-changed' });
    return { book };
  });

  app.delete<{ Params: { id: string } }>('/api/books/:id', async (req) => {
    mustBook(req.params.id);
    const removed = deleteBook(db, config.dataDir, req.params.id);
    bus.emit({ type: 'books-changed' });
    return { removed };
  });

  /**
   * 책 다시 분석 (분야를 바꾼 뒤 등).
   * includeEdited=false 이면 손으로 고친 사진은 건너뛴다 — 고친 내용이 지워지지 않게.
   */
  app.post<{ Params: { id: string }; Body: { includeEdited?: boolean; onlyFailed?: boolean } }>('/api/books/:id/reanalyze', async (req) => {
    const book = mustBook(req.params.id);
    if (req.body?.onlyFailed) return { queued: retryFailed(db, queue, book.id), skippedEdited: 0 };
    const includeEdited = req.body?.includeEdited === true;
    let queued = 0;
    let skippedEdited = 0;
    for (const p of listPhotosInBook(db, book.id)) {
      if (p.analysisStatus === 'pending' || p.analysisStatus === 'processing') continue;
      if (p.edited && !includeEdited) {
        skippedEdited++;
        continue;
      }
      if (markAnalysisPending(db, p.id)) queued++;
    }
    if (queued) queue.wake();
    bus.emit({ type: 'books-changed' });
    return { queued, skippedEdited };
  });

  /** 사진 한 장 올리기 (화면은 동시에 3장씩 보낸다) */
  app.post<{ Params: { id: string } }>('/api/books/:id/photos', async (req) => {
    const book = mustBook(req.params.id);
    const file = await req.file();
    if (!file) throw new UserError('올릴 사진이 없습니다');
    const bytes = await file.toBuffer();
    const r = await ingestPhoto({ db, dataDir: config.dataDir, image: config.image }, book.id, bytes, file.filename || 'photo');
    if (r.status === 'added') {
      // 연월이 없는 책은 첫 사진의 촬영 날짜로 채운다
      if (!getBook(db, book.id)?.visitYm && r.photo.capturedAt) {
        const ym = r.photo.capturedAt.slice(0, 7).replace('-', '.');
        try {
          updateBook(db, book.id, { visitYm: ym });
        } catch {
          /* 이상한 날짜면 그냥 둔다 */
        }
      }
      repairBook(db, book.id, config.pairingWindowSec);
      bus.emit({ type: 'photo-added', photo: r.photo });
      bus.emit({ type: 'books-changed' });
      queue.wake();
    }
    if (r.status === 'duplicate' && r.gpsFilled) bus.emit({ type: 'photo-updated', photo: r.gpsFilled });
    return r;
  });
}

/** 지도에서 찾은 동네 이름 (카카오 좌표→주소). 모양이 다르면 거절 */
export interface LocationAddress {
  region: string;
  lat: number;
  lng: number;
  /** kakao = 사진 GPS 좌표의 동네 이름 / kakao-place = 사진에 GPS 가 없어 레코드 이름으로 찾은 장소 (추정 위치) */
  source: 'kakao' | 'kakao-place';
  /** kakao-place: 찾은 장소 이름과 찾을 때 쓴 말 */
  place?: string;
  query?: string;
  /** 15단계: kakao-place 를 찾은 말이 녹음·메모에서 말한 곳(voice)인지 레코드·파일 이름(name)인지 */
  from?: 'voice' | 'name';
  at: string;
}
const shortText = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
export function cleanAddress(v: unknown): LocationAddress | null {
  if (v === null) return null;
  const a = v as Partial<LocationAddress> | undefined;
  const ok = a && typeof a.region === 'string' && a.region.trim() && a.region.length <= 120 && Number.isFinite(a.lat) && Number.isFinite(a.lng) && Math.abs(a.lat!) <= 90 && Math.abs(a.lng!) <= 180;
  if (!ok) throw new UserError('위치 정보 형식이 올바르지 않습니다');
  const source = a.source === 'kakao-place' ? 'kakao-place' : 'kakao';
  const place = source === 'kakao-place' ? shortText(a.place, 80) : undefined;
  const query = source === 'kakao-place' ? shortText(a.query, 80) : undefined;
  const from = source === 'kakao-place' && (a.from === 'voice' || a.from === 'name') ? a.from : undefined;
  return {
    region: a.region!.trim(),
    lat: a.lat!,
    lng: a.lng!,
    source,
    ...(place ? { place } : {}),
    ...(query ? { query } : {}),
    ...(from ? { from } : {}),
    at: typeof a.at === 'string' ? a.at : new Date().toISOString(),
  };
}
