/**
 * 9단계 ARCHIVIST 창구
 *  · PUT  /api/books/:id/memo       텍스트 메모
 *  · POST /api/books/:id/audio      맥북 마이크 녹음 (webm/m4a, 한 문헌철에 하나, 다시 녹음하면 바뀜)
 *  · GET  /api/places               소재지 좌표 (직접 입력 → 사진 GPS → 이름 검색)
 *  · PUT  /api/books/:id/geo        좌표 직접 입력
 *  · POST /api/books/:id/dossier    통합 문헌 분석 시작 (청구기호·초록·도판 캡션)
 *  · PATCH /api/photos/:id/plate    도판 캡션·채집 칩 고치기 (교정 내역 → 다음 분석 참고 예시)
 *  · GET  /api/catalog              서고 분류 색인
 *  · GET  /api/ledger.csv           기록대장 CSV (?books=a,b 또는 ?photos=a,b, 없으면 전체)
 */
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { AUDIO_MIME, audioExtFor, dossierRunning, editPlate, listClasses, runDossier, setBookClass } from '../archivist/run';
import { nowIso } from '../db/db';
import { type Book, getBook, listBooks, setBookGeo } from '../db/repo/books';
import { getPhoto } from '../db/repo/photos';
import { ledgerCsv, ledgerFileName } from '../export/ledger';
import { bookPlaces, normalizeLatLng, parseCoordText } from '../geo/places';
import { type AppContext, notFound, UserError } from './context';

/** 받는 음성 확장자 (맥북 마이크 녹음: Safari=.m4a(audio/mp4), Chrome=.webm) */
export const RECORDING_EXT = new Set(Object.keys(AUDIO_MIME));

/** 녹음한 음성을 문헌철에 붙인다 (예전 것은 지운다). 확장자는 MIME 에 맞춰 정한다 */
export function attachAudio(dataDir: string, db: AppContext['db'], bookId: string, bytes: Buffer, filename: string, mime = ''): Book {
  let ext = path.extname(filename).toLowerCase();
  if (!RECORDING_EXT.has(ext)) ext = mime ? audioExtFor(mime) : '';
  if (!RECORDING_EXT.has(ext)) throw new UserError(`녹음 음성은 ${[...RECORDING_EXT].join(' ')} 형식만 받습니다`);
  if (!bytes.length) throw new UserError('녹음된 소리가 없습니다');
  const dir = path.join(dataDir, 'audio', bookId);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const safe = `${path.basename(filename, path.extname(filename)).replace(/[^\w가-힣.\- ]/g, '_') || 'memo'}${ext}`;
  fs.writeFileSync(path.join(dir, safe), bytes);
  db.prepare('UPDATE books SET audio_key = ?, updated_at = ? WHERE id = ?').run(`audio/${bookId}/${safe}`, nowIso(), bookId);
  return getBook(db, bookId)!;
}


export function archiveRoutes(app: FastifyInstance, ctx: AppContext) {
  const { db, bus, config, provider } = ctx;
  const deps = { db, dataDir: config.dataDir, provider, bus, geminiMaxPx: config.gemini.maxPx };
  const mustBook = (id: string) => getBook(db, id) ?? (() => { throw notFound('문헌철'); })();

  /** 뒤에서 통합 분석 (화면은 실시간 소식으로 결과를 받는다) */
  const startDossier = (bookId: string) => {
    if (dossierRunning(bookId)) return false;
    runDossier(deps, bookId).catch((err) => console.warn(`[archivist] 통합 분석 실패 (${bookId}): ${(err as Error).message}`));
    return true;
  };

  app.get('/api/catalog', async () => ({ classes: listClasses(db), total: listBooks(db).length, unclassified: listBooks(db).filter((b) => !b.className).length }));

  app.put<{ Params: { id: string }; Body: { memo?: string } }>('/api/books/:id/memo', async (req) => {
    mustBook(req.params.id);
    const memo = String(req.body?.memo ?? '').slice(0, 4000);
    db.prepare('UPDATE books SET memo_text = ?, updated_at = ? WHERE id = ?').run(memo, nowIso(), req.params.id);
    bus.emit({ type: 'books-changed' });
    return { book: getBook(db, req.params.id) };
  });

  app.post<{ Params: { id: string } }>('/api/books/:id/audio', async (req) => {
    mustBook(req.params.id);
    const file = await req.file();
    if (!file) throw new UserError('올릴 음성 파일이 없습니다');
    const book = attachAudio(config.dataDir, db, req.params.id, await file.toBuffer(), file.filename || 'memo', file.mimetype);
    bus.emit({ type: 'books-changed' });
    return { book };
  });

  app.delete<{ Params: { id: string } }>('/api/books/:id/audio', async (req) => {
    mustBook(req.params.id);
    fs.rmSync(path.join(config.dataDir, 'audio', req.params.id), { recursive: true, force: true });
    db.prepare('UPDATE books SET audio_key = NULL, updated_at = ? WHERE id = ?').run(nowIso(), req.params.id);
    bus.emit({ type: 'books-changed' });
    return { book: getBook(db, req.params.id) };
  });

  app.post<{ Params: { id: string } }>('/api/books/:id/dossier', async (req) => {
    mustBook(req.params.id);
    return { started: startDossier(req.params.id) };
  });

  // 17단계: 분류 직접 고르기 / 새 분류 만들기
  app.put<{ Params: { id: string }; Body: { name?: unknown } }>('/api/books/:id/class', async (req) => {
    mustBook(req.params.id);
    const name = req.body?.name;
    if (typeof name !== 'string' || name.length > 40) throw new UserError('분류 이름을 적어 주세요');
    return setBookClass(db, ctx.bus, req.params.id, name);
  });

  app.patch<{ Params: { id: string }; Body: { caption?: string; details?: string[] } }>('/api/photos/:id/plate', async (req) => {
    if (!getPhoto(db, req.params.id)) throw notFound('도판');
    const b = req.body ?? {};
    if (b.details !== undefined && !Array.isArray(b.details)) throw new UserError('채집 칩 형식이 올바르지 않습니다');
    const photo = editPlate(db, req.params.id, { caption: typeof b.caption === 'string' ? b.caption : undefined, details: b.details });
    bus.emit({ type: 'photo-updated', photo });
    return { photo };
  });

  app.get<{ Querystring: { books?: string; photos?: string } }>('/api/ledger.csv', async (req, reply) => {
    let books = listBooks(db) as Book[];
    const ids = new Set<string>();
    for (const id of (req.query.books ?? '').split(',').filter(Boolean)) ids.add(id);
    for (const pid of (req.query.photos ?? '').split(',').filter(Boolean)) {
      const p = getPhoto(db, pid);
      if (p) ids.add(p.bookId);
    }
    if (ids.size) books = books.filter((b) => ids.has(b.id));
    books.sort((a, b) => (a.callNumber ?? '~').localeCompare(b.callNumber ?? '~') || a.createdAt.localeCompare(b.createdAt));
    const name = ledgerFileName();
    return reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="ledger.csv"; filename*=UTF-8''${encodeURIComponent(name)}`)
      .send(ledgerCsv(books));
  });

  /** 소재지: 문헌철마다 지도에 찍을 좌표 (직접 입력 → 사진 GPS 가운데 → 이름 검색 추정) */
  app.get('/api/places', async () => ({ places: bookPlaces(db) }));

  /** 좌표 직접 입력: { text: "37.4563, 126.7052" } 또는 { lat, lng }. { clear: true } 면 지운다 */
  app.put<{ Params: { id: string }; Body: { text?: string; lat?: unknown; lng?: unknown; clear?: boolean } }>('/api/books/:id/geo', async (req) => {
    mustBook(req.params.id);
    const b = req.body ?? {};
    let geo: { lat: number; lng: number } | null = null;
    if (!b.clear) {
      geo = typeof b.text === 'string' && b.text.trim() ? parseCoordText(b.text) : normalizeLatLng(b.lat, b.lng);
      if (!geo) throw new UserError('좌표는 "37.4563, 126.7052" 처럼 위도, 경도 두 숫자로 적어 주세요');
    }
    const book = setBookGeo(db, req.params.id, geo);
    bus.emit({ type: 'books-changed' });
    return { book, places: bookPlaces(db) };
  });
}
