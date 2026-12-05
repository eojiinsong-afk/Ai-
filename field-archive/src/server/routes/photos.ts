/** 사진 창구: 보기·글 고치기·태그 1클릭·캡션 짝·다시 분석·지우기 */
import type { FastifyInstance } from 'fastify';
import { getBook } from '../db/repo/books';
import {
  addTag,
  clearManualPairing,
  deletePhoto,
  getPhoto,
  type Photo,
  type PhotoTextPatch,
  removeTag,
  setManualPairing,
  updatePhotoText,
} from '../db/repo/photos';
import { captionSummary, repairAfterPhotoChange, repairBook } from '../pairing/apply';
import { reanalyzePhoto } from '../queue/retry';
import { type AppContext, notFound, UserError } from './context';

export function photoRoutes(app: FastifyInstance, ctx: AppContext) {
  const { db, bus, queue, config, vocabStore } = ctx;
  const must = (id: string) => {
    const p = getPhoto(db, id);
    if (!p) throw notFound('사진');
    return p;
  };
  /** 바뀐 사진을 열린 화면에 알리고, 태그가 바뀌었으면 캡션 짝도 다시 계산 */
  const changed = (photo: Photo, repair = false) => {
    if (repair) repairAfterPhotoChange(db, photo.id, config.pairingWindowSec);
    const fresh = getPhoto(db, photo.id) ?? photo;
    bus.emit({ type: 'photo-updated', photo: fresh });
    return { photo: fresh };
  };

  app.get<{ Params: { id: string } }>('/api/photos/:id', async (req) => {
    const photo = must(req.params.id);
    const caption = photo.pairedCaptionPhotoId ? getPhoto(db, photo.pairedCaptionPhotoId) : null;
    const artworks = (
      db.prepare('SELECT id FROM archive_photos WHERE paired_caption_photo_id = ? ORDER BY captured_at, seq').all(photo.id) as Array<{ id: string }>
    )
      .map((r) => getPhoto(db, r.id))
      .filter((p): p is Photo => p !== null);
    return {
      photo,
      book: getBook(db, photo.bookId),
      caption: caption ? { photo: caption, summary: captionSummary(caption) } : null,
      artworks,
    };
  });

  app.patch<{ Params: { id: string }; Body: PhotoTextPatch }>('/api/photos/:id', async (req) => {
    must(req.params.id);
    const b = req.body ?? {};
    const patch: PhotoTextPatch = {};
    for (const k of ['title', 'description', 'ocrText', 'domain'] as const) if (k in b) (patch as Record<string, unknown>)[k] = b[k];
    return changed(updatePhotoText(db, req.params.id, patch));
  });

  app.post<{ Params: { id: string }; Body: { word?: string } }>('/api/photos/:id/tags', async (req) => {
    must(req.params.id);
    const word = req.body?.word ?? '';
    if (!word.trim()) throw new UserError('추가할 태그를 입력해 주세요');
    return changed(addTag(db, vocabStore.vocabulary, req.params.id, word), true);
  });

  app.delete<{ Params: { id: string; tag: string } }>('/api/photos/:id/tags/:tag', async (req) => {
    must(req.params.id);
    return changed(removeTag(db, req.params.id, req.params.tag), true);
  });

  /** 캡션 짝을 손으로 지정 (captionId: null 이면 "캡션 없음"으로 고정) */
  app.put<{ Params: { id: string }; Body: { captionId?: string | null } }>('/api/photos/:id/caption', async (req) => {
    must(req.params.id);
    return changed(setManualPairing(db, req.params.id, req.body?.captionId ?? null));
  });

  /** 손으로 지정한 짝을 풀고 자동 계산으로 되돌리기 */
  app.delete<{ Params: { id: string } }>('/api/photos/:id/caption', async (req) => {
    const p = must(req.params.id);
    clearManualPairing(db, p.id);
    repairBook(db, p.bookId, config.pairingWindowSec);
    return changed(p);
  });

  app.post<{ Params: { id: string } }>('/api/photos/:id/reanalyze', async (req) => {
    must(req.params.id);
    const queued = reanalyzePhoto(db, queue, req.params.id);
    return { queued, ...changed(must(req.params.id)) };
  });

  app.delete<{ Params: { id: string } }>('/api/photos/:id', async (req) => {
    const p = must(req.params.id);
    deletePhoto(db, config.dataDir, p.id);
    repairBook(db, p.bookId, config.pairingWindowSec);
    bus.emit({ type: 'photo-deleted', photoId: p.id, bookId: p.bookId });
    bus.emit({ type: 'books-changed' });
    return { ok: true };
  });
}
