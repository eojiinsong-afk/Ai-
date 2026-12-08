/**
 * 9단계 ARCHIVIST 창구
 *  · POST /api/airdrop-intake       다운로드 폴더의 최근 사진·음성 → 새 문헌철 (+ 통합 분석 시작)
 *  · PUT  /api/books/:id/memo       텍스트 메모
 *  · POST /api/books/:id/audio      음성 메모 파일 (한 문헌철에 하나, 다시 올리면 바뀜)
 *  · POST /api/books/:id/dossier    통합 문헌 분석 시작 (청구기호·초록·도판 캡션)
 *  · PATCH /api/photos/:id/plate    도판 캡션·채집 칩 고치기 (교정 내역 → 다음 분석 참고 예시)
 *  · GET  /api/catalog              서고 분류 색인
 *  · GET  /api/ledger.csv           기록대장 CSV (?books=a,b 또는 ?photos=a,b, 없으면 전체)
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { FastifyInstance } from 'fastify';
import { AUDIO_MIME, dossierRunning, editPlate, listClasses, runDossier } from '../archivist/run';
import { nowIso } from '../db/db';
import { type Book, createBook, getBook, listBooks } from '../db/repo/books';
import { getPhoto } from '../db/repo/photos';
import { ledgerCsv, ledgerFileName } from '../export/ledger';
import { ingestPhoto } from '../ingest/ingest-photo';
import { repairBook } from '../pairing/apply';
import { type AppContext, notFound, UserError } from './context';

const run = promisify(execFile);
export const INTAKE_IMAGE = new Set(['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif']);
export const INTAKE_AUDIO = new Set(Object.keys(AUDIO_MIME));

/** 폴더에서 최근 N분 안에 들어온 사진·음성 (새 것부터). 숨김 파일·하위 폴더는 보지 않는다 */
export function recentIntakeFiles(dir: string, minutes: number, now = Date.now()): { images: string[]; audio: string[] } {
  if (!fs.existsSync(dir)) throw new UserError(`접수 폴더가 없습니다: ${dir}`);
  const since = now - minutes * 60_000;
  const files = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isFile() && !d.name.startsWith('.'))
    .map((d) => {
      const full = path.join(dir, d.name);
      const st = fs.statSync(full);
      // AirDrop 은 원래 수정 시각을 지키는 경우가 있어, 들어온 시각(birthtime/ctime)도 같이 본다
      return { full, ext: path.extname(d.name).toLowerCase(), t: Math.max(st.mtimeMs, st.birthtimeMs || 0, st.ctimeMs) };
    })
    .filter((f) => f.t >= since)
    .sort((a, b) => a.t - b.t);
  return { images: files.filter((f) => INTAKE_IMAGE.has(f.ext)).map((f) => f.full), audio: files.filter((f) => INTAKE_AUDIO.has(f.ext)).map((f) => f.full).reverse() };
}

/** 아이폰 HEIC → JPEG (맥 기본 sips). 맥이 아니면 원본 그대로 (사진 처리기가 직접 읽는다) */
async function readForIngest(file: string, tmpDir: string): Promise<{ bytes: Buffer; name: string }> {
  const ext = path.extname(file).toLowerCase();
  if ((ext === '.heic' || ext === '.heif') && process.platform === 'darwin') {
    fs.mkdirSync(tmpDir, { recursive: true });
    const out = path.join(tmpDir, `${path.basename(file, ext)}-${Date.now()}.jpg`);
    try {
      await run('sips', ['-s', 'format', 'jpeg', file, '--out', out]);
      return { bytes: fs.readFileSync(out), name: `${path.basename(file, ext)}.jpg` };
    } catch {
      /* sips 실패 → 원본으로 시도 */
    } finally {
      fs.rmSync(out, { force: true });
    }
  }
  return { bytes: fs.readFileSync(file), name: path.basename(file) };
}

/** 음성 파일을 문헌철에 붙인다 (예전 것은 지운다) */
export function attachAudio(dataDir: string, db: AppContext['db'], bookId: string, bytes: Buffer, filename: string): Book {
  const ext = path.extname(filename).toLowerCase();
  if (!INTAKE_AUDIO.has(ext)) throw new UserError(`음성은 ${[...INTAKE_AUDIO].join(' ')} 파일만 받습니다`);
  const dir = path.join(dataDir, 'audio', bookId);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const safe = path.basename(filename).replace(/[^\w가-힣.\- ]/g, '_');
  fs.writeFileSync(path.join(dir, safe), bytes);
  db.prepare('UPDATE books SET audio_key = ?, updated_at = ? WHERE id = ?').run(`audio/${bookId}/${safe}`, nowIso(), bookId);
  return getBook(db, bookId)!;
}

const stamp = (d: Date) => `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

export function archiveRoutes(app: FastifyInstance, ctx: AppContext) {
  const { db, bus, queue, config, provider } = ctx;
  const deps = { db, dataDir: config.dataDir, provider, bus };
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
    const book = attachAudio(config.dataDir, db, req.params.id, await file.toBuffer(), file.filename || 'memo.m4a');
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

  app.post<{ Body: { minutes?: number; memo?: string } }>('/api/airdrop-intake', async (req) => {
    const minutes = Math.min(1440, Math.max(1, Number(req.body?.minutes) || config.intake.minutes));
    const { images, audio } = recentIntakeFiles(config.intake.dir, minutes);
    if (!images.length && !audio.length) throw new UserError(`최근 ${minutes}분 안에 ${config.intake.dir} 에 들어온 사진·음성이 없습니다. 아이폰에서 AirDrop 으로 보낸 뒤 다시 눌러 주세요`);
    const now = new Date();
    const book = createBook(db, { title: `AirDrop 접수 ${stamp(now)}`, visitYm: `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, '0')}`, category: '건축' });
    let added = 0;
    const skipped: string[] = [];
    for (const f of images) {
      const { bytes, name } = await readForIngest(f, path.join(config.dataDir, 'tmp'));
      const r = await ingestPhoto({ db, dataDir: config.dataDir, image: config.image }, book.id, bytes, name);
      if (r.status === 'added') {
        added++;
        bus.emit({ type: 'photo-added', photo: r.photo });
      } else skipped.push(`${path.basename(f)} (${r.status === 'duplicate' ? '이미 있음' : r.reason})`);
    }
    if (audio[0]) attachAudio(config.dataDir, db, book.id, fs.readFileSync(audio[0]), path.basename(audio[0]));
    if (req.body?.memo?.trim()) db.prepare('UPDATE books SET memo_text = ? WHERE id = ?').run(req.body.memo.trim().slice(0, 4000), book.id);
    if (!added && !audio[0]) {
      // 빈 문헌철은 남기지 않는다
      db.prepare('DELETE FROM books WHERE id = ?').run(book.id);
      throw new UserError(`새 사진이 없습니다 — ${skipped.join(', ')}`);
    }
    repairBook(db, book.id, config.pairingWindowSec);
    bus.emit({ type: 'books-changed' });
    queue.wake();
    startDossier(book.id);
    return { book: getBook(db, book.id), added, audio: audio[0] ? path.basename(audio[0]) : null, skipped, dir: config.intake.dir, minutes };
  });
}
