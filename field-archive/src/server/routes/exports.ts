/** 공유 PDF 창구: 만들기 · 내려받기/보기 · Finder 에서 보기 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { type Book, getBook } from '../db/repo/books';
import { getPhoto, type Photo } from '../db/repo/photos';
import { exportFileName, PER_PAGE, type PdfTheme, type PerPage, parseCaption, uniqueName } from '../export/layout';
import { buildSharePdf, type ExportPhoto, type Orientation } from '../export/pdf';
import { captionSummary } from '../pairing/apply';
import { type AppContext, UserError } from './context';

const MAX_PHOTOS = 400;

/** exports 폴더 안의 PDF 만 (../ 같은 다른 곳은 거절) */
export function resolveExportFile(dataDir: string, name: string): string {
  const dir = path.join(dataDir, 'exports');
  const base = path.basename(name);
  if (base !== name || !/\.pdf$/i.test(base) || base.startsWith('.')) throw new UserError('PDF 파일 이름이 올바르지 않습니다');
  const file = path.join(dir, base);
  if (!fs.existsSync(file)) throw new UserError('PDF 파일을 찾을 수 없습니다', 404);
  return file;
}

/** 맥이면 Finder 에서 그 파일을 골라 보여 준다 (open -R) */
export type Revealer = (file: string) => Promise<void>;
export const revealInFinder: Revealer = (file) =>
  new Promise((resolve, reject) => {
    if (process.platform !== 'darwin') {
      reject(new UserError('Finder 에서 보기는 맥에서만 됩니다. PDF 열기나 내려받기를 써 주세요.', 501));
      return;
    }
    const child = spawn('open', ['-R', file], { stdio: 'ignore' });
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`open -R 실패 (${code})`))));
  });

export function exportRoutes(app: FastifyInstance, ctx: AppContext, reveal: Revealer = revealInFinder) {
  const { db, config } = ctx;
  const dir = path.join(config.dataDir, 'exports');

  app.post<{ Body: { photoIds?: unknown; title?: unknown; keywords?: unknown; perPage?: unknown; theme?: unknown; orientation?: unknown } }>('/api/exports', async (req) => {
    const b = req.body ?? {};
    const ids = Array.isArray(b.photoIds) ? [...new Set(b.photoIds.map(String))] : [];
    if (!ids.length) throw new UserError('트레이에 담긴 사진이 없습니다');
    if (ids.length > MAX_PHOTOS) throw new UserError(`한 번에 ${MAX_PHOTOS}장까지 만들 수 있습니다 (지금 ${ids.length}장)`);
    const perPage = (PER_PAGE as readonly number[]).includes(Number(b.perPage)) ? (Number(b.perPage) as PerPage) : 2;
    const theme: PdfTheme = b.theme === 'dark' ? 'dark' : 'light';
    const orientation: Orientation = b.orientation === 'landscape' ? 'landscape' : 'portrait';
    const keywords = Array.isArray(b.keywords) ? b.keywords.map(String).filter(Boolean).slice(0, 8) : [];

    const photos: ExportPhoto[] = [];
    const missing: string[] = [];
    const books = new Map<string, Book>();
    for (const id of ids) {
      const photo = getPhoto(db, id);
      if (!photo) {
        missing.push(id);
        continue;
      }
      if (!books.has(photo.bookId)) {
        const book = getBook(db, photo.bookId);
        if (book) books.set(book.id, book);
      }
      const caption: Photo | null = photo.pairedCaptionPhotoId ? getPhoto(db, photo.pairedCaptionPhotoId) : null;
      photos.push({ photo, artwork: caption ? parseCaption(captionSummary(caption)) : null });
    }
    if (!photos.length) throw new UserError('담긴 사진이 모두 지워졌습니다. 트레이를 비우고 다시 담아 주세요.');

    const fallback = [...books.values()].map((x) => x.title);
    const title = (typeof b.title === 'string' && b.title.trim() ? b.title.trim() : fallback.length > 1 ? `${fallback[0]} 외 ${fallback.length - 1}곳` : (fallback[0] ?? 'FIELD ARCHIVE')).slice(0, 120);
    const now = new Date();
    const result = await buildSharePdf({ title, keywords, perPage, theme, orientation, photos, books, dataDir: config.dataDir, now });
    fs.mkdirSync(dir, { recursive: true });
    const file = uniqueName(exportFileName(title, now), (n) => fs.existsSync(path.join(dir, n)));
    fs.writeFileSync(path.join(dir, file), result.pdf);
    return {
      file,
      url: `/api/exports/${encodeURIComponent(file)}`,
      bytes: result.pdf.byteLength,
      pages: result.pages,
      records: result.records,
      tracks: result.tracks,
      title,
      orientation,
      missing,
    };
  });

  /** PDF 보기 (?download=1 이면 내려받기) */
  app.get<{ Params: { file: string }; Querystring: { download?: string } }>('/api/exports/:file', async (req, reply) => {
    const file = resolveExportFile(config.dataDir, req.params.file);
    const name = encodeURIComponent(path.basename(file));
    reply.header('content-type', 'application/pdf');
    // 한글 이름(filename*) + 한글을 못 읽는 프로그램용 영문 이름
    const ascii = path.basename(file).replace(/[^\x20-\x7e]+/g, '_').replace(/["\\]/g, '');
    reply.header('content-disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${ascii}"; filename*=UTF-8''${name}`);
    reply.header('cache-control', 'no-store');
    return reply.send(fs.createReadStream(file));
  });

  app.post<{ Params: { file: string } }>('/api/exports/:file/reveal', async (req) => {
    await reveal(resolveExportFile(config.dataDir, req.params.file));
    return { ok: true };
  });
}
