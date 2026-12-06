/**
 * 사진 한 장 들여오기: 처리(1-2단계) → 책에 저장(1-3단계).
 * 이미 있는 사진·지원하지 않는 파일은 오류로 멈추지 않고 결과로 알려 준다.
 */
import path from 'node:path';
import type { Db } from '../db/db';
import { DuplicatePhotoError, type DuplicateInfo, fillMissingGps, findByFingerprint, noteMissingGps, insertPhoto, type Photo } from '../db/repo/photos';
import { detectImage } from '../images/detect';
import { readPhotoMetadata } from '../images/exif';
import { type ProcessOptions, processPhoto, UnsupportedFileError } from '../images/pipeline';

export interface IngestContext {
  db: Db;
  dataDir: string;
  image: Omit<ProcessOptions, 'tmpDir' | 'isDuplicate'>;
}

export type IngestResult =
  | { status: 'added'; photo: Photo; timingsMs: number }
  | { status: 'duplicate'; filename: string; existing: DuplicateInfo; message: string; /** 위치가 없던 기존 사진에 이번에 위치를 채웠으면 그 사진 */ gpsFilled?: Photo }
  | { status: 'skipped'; filename: string; reason: string; category: 'video' | 'sidecar' | 'image' | 'other' };

export async function ingestPhoto(ctx: IngestContext, bookId: string, bytes: Buffer, filename: string): Promise<IngestResult> {
  const name = path.basename(filename);
  const started = Date.now();
  try {
    const r = await processPhoto(bytes, name, {
      ...ctx.image,
      tmpDir: path.join(ctx.dataDir, 'tmp'),
      isDuplicate: (fp) => findByFingerprint(ctx.db, fp) !== null,
    });
    if (r.status === 'duplicate') {
      const existing = findByFingerprint(ctx.db, r.fingerprint)!;
      // 예전에 위치를 못 읽은 사진이면, 이번에 읽은 위치로 채운다 (같은 원본 폴더를 다시 놓기)
      const det = detectImage(bytes, name);
      const meta = det.supported ? await readPhotoMetadata(bytes, det.kind) : null;
      const gpsFilled = meta?.gps
        ? (fillMissingGps(ctx.db, existing.photoId, meta.gps) ?? undefined)
        : meta
          ? (noteMissingGps(ctx.db, existing.photoId, meta) ?? undefined)
          : undefined;
      const message = gpsFilled && meta?.gps ? `이미 '${existing.bookLabel}' 책에 있음 · 위치 정보를 채웠습니다` : `이미 '${existing.bookLabel}' 책에 있음`;
      return { status: 'duplicate', filename: name, existing, message, ...(gpsFilled ? { gpsFilled } : {}) };
    }
    const photo = insertPhoto(ctx.db, ctx.dataDir, bookId, name, r);
    return { status: 'added', photo, timingsMs: Date.now() - started };
  } catch (err) {
    if (err instanceof UnsupportedFileError)
      return { status: 'skipped', filename: name, reason: err.detection.reason, category: err.detection.category };
    if (err instanceof DuplicatePhotoError)
      return { status: 'duplicate', filename: name, existing: err.existing, message: `이미 '${err.existing.bookLabel}' 책에 있음` };
    throw err;
  }
}
