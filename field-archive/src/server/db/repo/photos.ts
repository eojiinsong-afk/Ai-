/** 사진 — 저장·조회·태그 고치기·분석 상태·삭제 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DominantColor } from '../../images/colors';
import type { PhotoWarning, ProcessedPhoto, StoredMetadata } from '../../images/pipeline';
import { cleanWord, type Domain, normalizeKey, type Vocabulary } from '../../vocab/vocabulary';
import { type Db, nowIso } from '../db';
import { newId } from '../ids';
import { bookLabel, BookNotFoundError, getBook, thumbKeyOf } from './books';

export type AnalysisStatus = 'pending' | 'processing' | 'done' | 'failed';

export interface Photo {
  id: string;
  bookId: string;
  filename: string;
  /** data 폴더 기준 저장본 경로 */
  objectKey: string;
  thumbKey: string;
  /** 18단계: 자동 보정 전 사진 (없으면 보정한 적 없음) */
  originalKey: string | null;
  /** 지금 적용 중인 수직·수평 보정 각도 (시계 방향 +) */
  straightenDeg: number;
  /** 자동으로 찾아낸 각도 ([자동] 으로 되돌릴 때) */
  autoDeg: number;
  mime: string;
  fingerprint: string;
  width: number;
  height: number;
  originalBytes: number;
  outputBytes: number;
  /** 현지 촬영 시각 'YYYY-MM-DDTHH:mm:ss' */
  capturedAt: string | null;
  metadata: Partial<StoredMetadata>;
  warnings: PhotoWarning[];
  locationAddress: unknown | null;
  dominantColors: DominantColor[];
  domain: Domain | null;
  title: string;
  tags: string[];
  extraTags: string[];
  description: string;
  ocrText: string;
  pairedCaptionPhotoId: string | null;
  /** 짝을 손으로 지정했는지 (자동 계산이 덮어쓰지 않음) */
  pairingManual: boolean;
  /** 분석 뒤 사람이 제목·설명·글자·태그를 고쳤는지 */
  edited: boolean;
  /** 9단계: 도판 캡션 (메모에서 뽑은 디테일을 맞춰 붙인 한 줄) */
  plateCaption: string;
  /** 채집 요소 칩 */
  detailTags: string[];
  /** 사람이 캡션·칩을 고쳤는지 */
  plateEdited: boolean;
  analysisStatus: AnalysisStatus;
  analysisError: string | null;
  analysisStartedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DuplicateInfo {
  photoId: string;
  bookId: string;
  bookTitle: string;
  /** "경복궁 / 2026.03" */
  bookLabel: string;
}

export class DuplicatePhotoError extends Error {
  constructor(public readonly existing: DuplicateInfo) {
    super(`이미 '${existing.bookLabel}' 책에 있는 사진입니다`);
    this.name = 'DuplicatePhotoError';
  }
}

export class PhotoNotFoundError extends Error {
  constructor(id: string) {
    super(`사진을 찾을 수 없습니다 (${id})`);
    this.name = 'PhotoNotFoundError';
  }
}

type Row = Record<string, unknown>;

function json<T>(v: unknown, fallback: T): T {
  if (typeof v !== 'string' || v === '') return fallback;
  try {
    return JSON.parse(v) as T;
  } catch {
    return fallback;
  }
}

export function toPhoto(r: Row): Photo {
  return {
    id: r.id as string,
    bookId: r.book_id as string,
    filename: r.filename as string,
    objectKey: r.object_key as string,
    thumbKey: thumbKeyOf(r.id as string),
    originalKey: (r.original_key as string | null) ?? null,
    straightenDeg: Number(r.straighten_deg ?? 0),
    autoDeg: Number(r.auto_deg ?? 0),
    mime: r.mime as string,
    fingerprint: r.fingerprint as string,
    width: Number(r.width),
    height: Number(r.height),
    originalBytes: Number(r.original_bytes),
    outputBytes: Number(r.output_bytes),
    capturedAt: (r.captured_at as string | null) ?? null,
    metadata: json(r.metadata_json, {}),
    warnings: json(r.warnings_json, []),
    locationAddress: json(r.location_address_json, null),
    dominantColors: json(r.dominant_colors_json, []),
    domain: (r.domain as Domain | null) ?? null,
    title: r.title as string,
    tags: json(r.tags_json, []),
    extraTags: json(r.extra_tags_json, []),
    description: r.description as string,
    ocrText: r.ocr_text as string,
    pairedCaptionPhotoId: (r.paired_caption_photo_id as string | null) ?? null,
    pairingManual: Number(r.pairing_manual ?? 0) === 1,
    edited: Number(r.edited ?? 0) === 1,
    plateCaption: (r.plate_caption as string | null) ?? '',
    detailTags: json(r.detail_tags_json, []),
    plateEdited: Number(r.plate_edited ?? 0) === 1,
    analysisStatus: r.analysis_status as AnalysisStatus,
    analysisError: (r.analysis_error as string | null) ?? null,
    analysisStartedAt: (r.analysis_started_at as string | null) ?? null,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  };
}

/** 파일이 중간에 깨지지 않도록 임시 이름으로 다 쓴 뒤 바꿔치기 */
function writeFileAtomic(file: string, data: Buffer): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

export function findByFingerprint(db: Db, fingerprint: string): DuplicateInfo | null {
  const r = db
    .prepare(
      `SELECT p.id AS photo_id, b.id AS book_id, b.title, b.visit_ym
       FROM archive_photos p JOIN books b ON b.id = p.book_id WHERE p.fingerprint = ?`,
    )
    .get(fingerprint) as Row | undefined;
  if (!r) return null;
  const title = r.title as string;
  return {
    photoId: r.photo_id as string,
    bookId: r.book_id as string,
    bookTitle: title,
    bookLabel: bookLabel({ title, visitYm: (r.visit_ym as string | null) ?? null }),
  };
}

/**
 * 처리한 사진을 책에 저장한다.
 * ① 저장본·썸네일 파일을 쓰고 ② 데이터베이스에 기록. ②가 실패하면 ①의 파일도 지운다.
 * 같은 사진이 이미 있으면 DuplicatePhotoError.
 */
export function insertPhoto(
  db: Db,
  dataDir: string,
  bookId: string,
  filename: string,
  processed: ProcessedPhoto,
  hooks: { beforeInsert?: () => void } = {},
): Photo {
  if (!getBook(db, bookId)) throw new BookNotFoundError(bookId);
  const existing = findByFingerprint(db, processed.fingerprint);
  if (existing) throw new DuplicatePhotoError(existing);

  const id = newId('p');
  const objectKey = `images/${bookId}/${id}.webp`;
  const thumbKey = thumbKeyOf(id);
  const imageFile = path.join(dataDir, objectKey);
  const thumbFile = path.join(dataDir, thumbKey);
  const originalKey = processed.original ? `images/${bookId}/${id}.orig.webp` : null;
  const cleanup = () => {
    fs.rmSync(imageFile, { force: true });
    fs.rmSync(thumbFile, { force: true });
    if (originalKey) fs.rmSync(path.join(dataDir, originalKey), { force: true });
  };

  try {
    writeFileAtomic(imageFile, processed.image);
    writeFileAtomic(thumbFile, processed.thumbnail.data);
    if (originalKey && processed.original) writeFileAtomic(path.join(dataDir, originalKey), processed.original);
    hooks.beforeInsert?.();
    const t = nowIso();
    db.prepare(
      `INSERT INTO archive_photos (
         id, book_id, filename, object_key, mime, fingerprint, width, height, original_bytes, output_bytes,
         captured_at, metadata_json, warnings_json, dominant_colors_json, straighten_deg, auto_deg, original_key, analysis_status, created_at, updated_at)
       VALUES (
         :id, :bookId, :filename, :objectKey, :mime, :fingerprint, :width, :height, :originalBytes, :outputBytes,
         :capturedAt, :metadata, :warnings, :colors, :deg, :deg, :originalKey, 'pending', :t, :t)`,
    ).run({
      id,
      bookId,
      filename,
      objectKey,
      mime: processed.mime,
      fingerprint: processed.fingerprint,
      width: processed.width,
      height: processed.height,
      originalBytes: processed.originalBytes,
      outputBytes: processed.outputBytes,
      capturedAt: processed.metadata.capturedAt,
      metadata: JSON.stringify(processed.metadata),
      warnings: JSON.stringify(processed.warnings),
      colors: JSON.stringify(processed.dominantColors),
      deg: processed.straightenDeg,
      originalKey,
      t,
    });
  } catch (err) {
    cleanup();
    // 동시에 같은 사진이 올라와 먼저 저장된 경우
    if (/UNIQUE constraint failed: archive_photos\.fingerprint/.test((err as Error).message)) {
      const dup = findByFingerprint(db, processed.fingerprint);
      if (dup) throw new DuplicatePhotoError(dup);
    }
    throw err;
  }
  db.prepare('UPDATE books SET updated_at = ? WHERE id = ?').run(nowIso(), bookId);
  return getPhoto(db, id)!;
}

/**
 * 위치가 없던 사진에 위치만 채운다 (같은 원본을 다시 놓았는데 이번에는 위치를 읽었을 때).
 * 이미 위치가 있으면 그대로 두고 null.
 */
export function fillMissingGps(db: Db, id: string, gps: { lat: number; lng: number; alt: number | null }): Photo | null {
  const p = getPhoto(db, id);
  if (!p || (p.metadata as { gps?: unknown }).gps) return null;
  const metadata = { ...p.metadata, gps, gpsNote: 'ok' };
  const warnings = (p.warnings as Array<{ code?: string }>).filter((w) => w?.code !== 'no_gps');
  db.prepare('UPDATE archive_photos SET metadata_json = ?, warnings_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(metadata), JSON.stringify(warnings), nowIso(), id);
  return getPhoto(db, id);
}

/** 예전에 올린 사진(위치 없는 이유를 몰랐던 사진)에 이유만 적어 둔다. 바뀐 게 있으면 사진, 없으면 null */
export function noteMissingGps(db: Db, id: string, note: { gpsNote: string; gpsRaw: string | null }): Photo | null {
  const p = getPhoto(db, id);
  const m = p?.metadata as { gps?: unknown; gpsNote?: unknown } | undefined;
  if (!p || m?.gps || m?.gpsNote === note.gpsNote) return null;
  const metadata = { ...p.metadata, gpsNote: note.gpsNote, gpsRaw: note.gpsRaw };
  db.prepare('UPDATE archive_photos SET metadata_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(metadata), nowIso(), id);
  return getPhoto(db, id);
}

export function getPhoto(db: Db, id: string): Photo | null {
  const r = db.prepare('SELECT * FROM archive_photos WHERE id = ?').get(id) as Row | undefined;
  return r ? toPhoto(r) : null;
}

function mustGet(db: Db, id: string): Photo {
  const p = getPhoto(db, id);
  if (!p) throw new PhotoNotFoundError(id);
  return p;
}

/** 책 안의 사진: 촬영 시각 순 (시각 없는 사진은 뒤에, 올린 순서대로) */
export function listPhotosInBook(db: Db, bookId: string): Photo[] {
  return (
    db
      .prepare(
        `SELECT * FROM archive_photos WHERE book_id = ?
         ORDER BY captured_at IS NULL, captured_at, seq`,
      )
      .all(bookId) as Row[]
  ).map(toPhoto);
}

/** 태그 저장. byHand: 사람이 고친 것인지 (단어장 편입으로 자동으로 올리는 경우는 아님) */
function saveTags(db: Db, id: string, tags: string[], extraTags: string[], byHand = true): Photo {
  db.prepare(
    `UPDATE archive_photos SET tags_json = ?, extra_tags_json = ?, edited = CASE WHEN ? THEN 1 ELSE edited END, updated_at = ? WHERE id = ?`,
  ).run(JSON.stringify(tags), JSON.stringify(extraTags), byHand ? 1 : 0, nowIso(), id);
  return getPhoto(db, id)!;
}

/**
 * 태그 1클릭 추가. 단어장에 있으면(동의어 포함) 표준 태그로, 없으면 보조 태그로.
 * 손으로 고치는 경우라 개수 제한은 두지 않는다.
 */
export function addTag(db: Db, vocab: Vocabulary, id: string, word: string): Photo {
  const photo = mustGet(db, id);
  const w = cleanWord(word);
  if (!normalizeKey(w)) throw new Error('추가할 태그가 비어 있습니다');
  const canon = vocab.canonical(w);
  if (canon) {
    if (photo.tags.includes(canon)) return photo;
    // 같은 단어가 보조 태그에 있었다면 표준으로 옮긴다
    const extra = photo.extraTags.filter((t) => normalizeKey(t) !== normalizeKey(canon));
    return saveTags(db, id, [...photo.tags, canon], extra);
  }
  if (photo.extraTags.some((t) => normalizeKey(t) === normalizeKey(w))) return photo;
  return saveTags(db, id, photo.tags, [...photo.extraTags, w]);
}

/** 태그 1클릭 삭제 (표준·보조 어느 쪽이든) */
export function removeTag(db: Db, id: string, tag: string): Photo {
  const photo = mustGet(db, id);
  const key = normalizeKey(tag);
  return saveTags(
    db,
    id,
    photo.tags.filter((t) => normalizeKey(t) !== key),
    photo.extraTags.filter((t) => normalizeKey(t) !== key),
  );
}

/** 단어장에 새 단어가 편입된 뒤: 보조 태그에 있던 그 단어를 표준 태그로 올린다 (모든 사진) */
export function promoteExtraTag(db: Db, vocab: Vocabulary, word: string): number {
  const canon = vocab.canonical(word);
  if (!canon) return 0;
  const key = normalizeKey(word);
  const rows = db
    .prepare(`SELECT p.* FROM archive_photos p JOIN photo_tags t ON t.photo_id = p.id WHERE t.kind = 'extra'`)
    .all() as Row[];
  let n = 0;
  for (const r of rows.map(toPhoto)) {
    if (!r.extraTags.some((t) => normalizeKey(t) === key)) continue;
    const tags = r.tags.includes(canon) ? r.tags : [...r.tags, canon];
    saveTags(db, r.id, tags, r.extraTags.filter((t) => normalizeKey(t) !== key), false);
    n++;
  }
  return n;
}

export interface PhotoTextPatch {
  title?: string;
  description?: string;
  ocrText?: string;
  domain?: Domain | null;
}

export function updatePhotoText(db: Db, id: string, patch: PhotoTextPatch): Photo {
  const p = mustGet(db, id);
  db.prepare(
    `UPDATE archive_photos SET title = :title, description = :description, ocr_text = :ocrText, domain = :domain, edited = 1, updated_at = :t
     WHERE id = :id`,
  ).run({
    title: patch.title?.trim() ?? p.title,
    description: patch.description?.trim() ?? p.description,
    ocrText: patch.ocrText ?? p.ocrText,
    domain: patch.domain === undefined ? p.domain : patch.domain,
    t: nowIso(),
    id,
  });
  return getPhoto(db, id)!;
}

// ── AI 분석 상태 ──

export interface AnalysisResult {
  domain: Domain;
  title: string;
  tags: string[];
  extraTags: string[];
  description: string;
  ocrText: string;
}

export function markAnalysisProcessing(db: Db, id: string): void {
  db.prepare(
    `UPDATE archive_photos SET analysis_status = 'processing', analysis_error = NULL, analysis_started_at = ?, updated_at = ?
     WHERE id = ?`,
  ).run(nowIso(), nowIso(), id);
}

export function applyAnalysisResult(db: Db, id: string, r: AnalysisResult): Photo {
  mustGet(db, id);
  db.prepare(
    `UPDATE archive_photos SET domain = :domain, title = :title, tags_json = :tags, extra_tags_json = :extra,
       description = :description, ocr_text = :ocr, analysis_status = 'done', analysis_error = NULL, edited = 0, updated_at = :t
     WHERE id = :id`,
  ).run({
    domain: r.domain,
    title: r.title.trim(),
    tags: JSON.stringify(r.tags),
    extra: JSON.stringify(r.extraTags),
    description: r.description.trim(),
    ocr: r.ocrText,
    t: nowIso(),
    id,
  });
  return getPhoto(db, id)!;
}

export function markAnalysisFailed(db: Db, id: string, error: string): void {
  db.prepare(`UPDATE archive_photos SET analysis_status = 'failed', analysis_error = ?, updated_at = ? WHERE id = ?`).run(
    error,
    nowIso(),
    id,
  );
}

/** 분석 대기 중인 사진 (올린 순서대로) */
export function listPendingPhotoIds(db: Db, limit = 100): string[] {
  return (
    db.prepare(`SELECT id FROM archive_photos WHERE analysis_status = 'pending' ORDER BY seq LIMIT ?`).all(limit) as Row[]
  ).map((r) => r.id as string);
}

/** 프로그램이 분석 도중 꺼졌다면 '분석 중' 사진을 다시 대기로 (시작할 때 한 번) */
export function resetInterruptedAnalysis(db: Db): number {
  return Number(
    db
      .prepare(`UPDATE archive_photos SET analysis_status = 'pending', analysis_started_at = NULL WHERE analysis_status = 'processing'`)
      .run().changes,
  );
}

/** 실패한 사진만 다시 대기로 (완료된 사진은 건드리지 않음). 돌려주는 값: 다시 대기로 옮긴 수 */
export function requeueFailed(db: Db, bookId?: string): number {
  const sql = `UPDATE archive_photos SET analysis_status = 'pending', analysis_error = NULL, analysis_started_at = NULL
               WHERE analysis_status = 'failed'${bookId ? ' AND book_id = ?' : ''}`;
  const stmt = db.prepare(sql);
  return Number((bookId ? stmt.run(bookId) : stmt.run()).changes);
}

/** 분석을 다시 대기로 (멈춤·중단·다시 분석). 분석 중이던 사진도 대기로 돌린다 */
export function markAnalysisPending(db: Db, id: string): boolean {
  const r = db
    .prepare(
      `UPDATE archive_photos SET analysis_status = 'pending', analysis_error = NULL, analysis_started_at = NULL, updated_at = ?
       WHERE id = ?`,
    )
    .run(nowIso(), id);
  return Number(r.changes) > 0;
}

/** 분석 상태별 사진 수 (책 하나 또는 전체) */
export function countByStatus(db: Db, bookId?: string): Record<AnalysisStatus, number> {
  const rows = (
    bookId
      ? db.prepare('SELECT analysis_status s, COUNT(*) n FROM archive_photos WHERE book_id = ? GROUP BY s').all(bookId)
      : db.prepare('SELECT analysis_status s, COUNT(*) n FROM archive_photos GROUP BY s').all()
  ) as Row[];
  const out: Record<AnalysisStatus, number> = { pending: 0, processing: 0, done: 0, failed: 0 };
  for (const r of rows) out[r.s as AnalysisStatus] = Number(r.n);
  return out;
}

/** 자동 짝짓기 결과 저장 (손으로 지정한 짝은 건드리지 않음) */
export function setPairedCaption(db: Db, id: string, captionPhotoId: string | null): void {
  db.prepare('UPDATE archive_photos SET paired_caption_photo_id = ?, updated_at = ? WHERE id = ? AND pairing_manual = 0').run(
    captionPhotoId,
    nowIso(),
    id,
  );
}

/** 짝을 손으로 지정 (captionPhotoId = null 이면 "캡션 없음"으로 고정) */
export function setManualPairing(db: Db, id: string, captionPhotoId: string | null): Photo {
  const photo = mustGet(db, id);
  if (captionPhotoId !== null) {
    if (captionPhotoId === id) throw new Error('자기 자신을 캡션으로 지정할 수 없습니다');
    const caption = mustGet(db, captionPhotoId);
    if (caption.bookId !== photo.bookId) throw new Error('같은 책의 사진만 캡션으로 지정할 수 있습니다');
  }
  db.prepare('UPDATE archive_photos SET paired_caption_photo_id = ?, pairing_manual = 1, updated_at = ? WHERE id = ?').run(
    captionPhotoId,
    nowIso(),
    id,
  );
  return getPhoto(db, id)!;
}

/** "자동으로 되돌리기": 손 지정 표시를 지운다 (다음 짝짓기 계산 때 자동으로 정해짐) */
export function clearManualPairing(db: Db, id: string): void {
  mustGet(db, id);
  db.prepare('UPDATE archive_photos SET pairing_manual = 0, updated_at = ? WHERE id = ?').run(nowIso(), id);
}

export function deletePhoto(db: Db, dataDir: string, id: string): void {
  const p = mustGet(db, id);
  db.prepare('DELETE FROM archive_photos WHERE id = ?').run(id);
  fs.rmSync(path.join(dataDir, p.objectKey), { force: true });
  fs.rmSync(path.join(dataDir, p.thumbKey), { force: true });
  if (p.originalKey) fs.rmSync(path.join(dataDir, p.originalKey), { force: true });
}
