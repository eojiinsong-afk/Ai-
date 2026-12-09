/** 책 — 만들기·고치기·목록·지우기 */
import fs from 'node:fs';
import path from 'node:path';
import type { Domain } from '../../vocab/vocabulary';
import { type Db, nowIso, transaction } from '../db';
import { newId } from '../ids';

export interface Book {
  id: string;
  title: string;
  /** 'YYYY.MM' */
  visitYm: string | null;
  category: Domain;
  coverPhotoId: string | null;
  description: string;
  locationAddress: unknown | null;
  /** 9단계: 청구기호 '540.시장-2612-01' */
  callNumber: string | null;
  /** 분류명 '시장' */
  className: string | null;
  /** 통합 문헌 분석 결과 (서지 항목·3줄 초록·음성 원문) */
  dossier: Dossier | null;
  dossierStatus: 'none' | 'processing' | 'done' | 'failed';
  dossierError: string | null;
  /** 텍스트 메모 */
  memo: string;
  /** 음성 메모 파일 (data 기준 경로) */
  audioKey: string | null;
  /** 12단계: 직접 입력한 좌표 (WGS84). 사진 GPS 보다 먼저 지도에 쓴다 */
  geo: { lat: number; lng: number } | null;
  createdAt: string;
  updatedAt: string;
}

/** 서지 항목 — 언급이 없는 칸은 빈 글자 */
export interface Dossier {
  title: string;
  location: string;
  structure: string;
  circulation: string;
  alteration: string;
  details: string[];
  /** 3줄 초록: 대상·성격 / 물성·변형 / 채집 요소 */
  abstract: string[];
  transcript: string;
  /** 15단계: 메모·음성에서 말한 주소·장소 — 사진 GPS 가 없을 때 지도 검색어 1순위 (이전 서지엔 없음) */
  spokenPlace?: string;
  model: string;
  analyzedAt: string;
}

export interface BookSummary extends Book {
  photoCount: number;
  /** 표지로 쓸 사진 (지정한 표지, 없으면 가장 먼저 찍은 사진) */
  coverPhoto: { id: string; thumbKey: string; width: number; height: number } | null;
  /** 아직 분석이 끝나지 않은 사진 수 */
  pendingCount: number;
  failedCount: number;
}

export class BookNotFoundError extends Error {
  constructor(id: string) {
    super(`책을 찾을 수 없습니다 (${id})`);
    this.name = 'BookNotFoundError';
  }
}

const YM = /^\d{4}\.(0[1-9]|1[0-2])$/;

/** 책 이름표: "경복궁 / 2026.03" */
export function bookLabel(book: Pick<Book, 'title' | 'visitYm'>): string {
  return book.visitYm ? `${book.title} / ${book.visitYm}` : book.title;
}

export const thumbKeyOf = (photoId: string) => `thumbs/${photoId}.webp`;

type Row = Record<string, unknown>;

const parseJson = (v: unknown): unknown => {
  if (typeof v !== 'string' || v === '') return null;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
};

function toBook(r: Row): Book {
  return {
    id: r.id as string,
    title: r.title as string,
    visitYm: (r.visit_ym as string | null) ?? null,
    category: r.category as Domain,
    coverPhotoId: (r.cover_photo_id as string | null) ?? null,
    description: r.description as string,
    locationAddress: parseJson(r.location_address_json),
    callNumber: (r.call_number as string | null) ?? null,
    className: (r.class_name as string | null) ?? null,
    dossier: parseJson(r.dossier_json) as Dossier | null,
    dossierStatus: ((r.dossier_status as string | null) ?? 'none') as Book['dossierStatus'],
    dossierError: (r.dossier_error as string | null) ?? null,
    memo: (r.memo_text as string | null) ?? '',
    audioKey: (r.audio_key as string | null) ?? null,
    geo: typeof r.geo_lat === 'number' && typeof r.geo_lng === 'number' ? { lat: r.geo_lat, lng: r.geo_lng } : null,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  };
}

function validate(input: { title?: string; visitYm?: string | null; category?: string }) {
  if (input.title !== undefined && input.title.trim() === '') throw new Error('책 제목(장소명 또는 전시명)을 입력해 주세요');
  if (input.title !== undefined && input.title.trim().length > 100) throw new Error('책 제목은 100자 이하로 입력해 주세요');
  if (input.visitYm && !YM.test(input.visitYm)) throw new Error(`방문 연월은 2026.03 처럼 적어 주세요 (현재: ${input.visitYm})`);
  if (input.category !== undefined && input.category !== '건축' && input.category !== '전시')
    throw new Error('분야는 건축 또는 전시만 가능합니다');
}

export interface NewBook {
  title: string;
  visitYm?: string | null;
  category: Domain;
  description?: string;
}

export function createBook(db: Db, input: NewBook): Book {
  validate(input);
  const id = newId('b');
  const t = nowIso();
  db.prepare(
    `INSERT INTO books (id, title, visit_ym, category, description, created_at, updated_at)
     VALUES (:id, :title, :visitYm, :category, :description, :t, :t)`,
  ).run({
    id,
    title: input.title.trim(),
    visitYm: input.visitYm ?? null,
    category: input.category,
    description: input.description?.trim() ?? '',
    t,
  });
  return getBook(db, id)!;
}

export function getBook(db: Db, id: string): Book | null {
  const r = db.prepare('SELECT * FROM books WHERE id = ?').get(id) as Row | undefined;
  return r ? toBook(r) : null;
}

/** 같은 이름·연월의 책 찾기 (폴더를 다시 드롭했을 때 같은 책에 넣기 위함) */
export function findBook(db: Db, title: string, visitYm: string | null): Book | null {
  const r = db
    .prepare('SELECT * FROM books WHERE title = ? AND visit_ym IS ? ORDER BY created_at LIMIT 1')
    .get(title.trim(), visitYm) as Row | undefined;
  return r ? toBook(r) : null;
}

export function listBooks(db: Db): BookSummary[] {
  const rows = db
    .prepare(
      `SELECT b.*,
         (SELECT COUNT(*) FROM archive_photos p WHERE p.book_id = b.id) AS photo_count,
         (SELECT COUNT(*) FROM archive_photos p WHERE p.book_id = b.id AND p.analysis_status IN ('pending', 'processing')) AS pending_count,
         (SELECT COUNT(*) FROM archive_photos p WHERE p.book_id = b.id AND p.analysis_status = 'failed') AS failed_count,
         COALESCE(b.cover_photo_id,
           (SELECT p.id FROM archive_photos p WHERE p.book_id = b.id
             ORDER BY p.captured_at IS NULL, p.captured_at, p.seq LIMIT 1)) AS cover_id
       FROM books b
       ORDER BY b.visit_ym IS NULL, b.visit_ym DESC, b.created_at DESC`,
    )
    .all() as Row[];
  const cover = db.prepare('SELECT id, width, height FROM archive_photos WHERE id = ?');
  return rows.map((r) => {
    const c = r.cover_id ? (cover.get(r.cover_id as string) as Row | undefined) : undefined;
    return {
      ...toBook(r),
      photoCount: Number(r.photo_count),
      pendingCount: Number(r.pending_count),
      failedCount: Number(r.failed_count),
      coverPhoto: c ? { id: c.id as string, thumbKey: thumbKeyOf(c.id as string), width: Number(c.width), height: Number(c.height) } : null,
    };
  });
}

export interface BookPatch {
  title?: string;
  visitYm?: string | null;
  category?: Domain;
  description?: string;
  coverPhotoId?: string | null;
  locationAddress?: unknown | null;
}

export function updateBook(db: Db, id: string, patch: BookPatch): Book {
  validate(patch);
  const book = getBook(db, id);
  if (!book) throw new BookNotFoundError(id);
  if (patch.coverPhotoId) {
    const owner = db.prepare('SELECT book_id FROM archive_photos WHERE id = ?').get(patch.coverPhotoId) as Row | undefined;
    if (!owner || owner.book_id !== id) throw new Error('표지는 이 책에 있는 사진만 고를 수 있습니다');
  }
  const next = {
    title: patch.title?.trim() ?? book.title,
    visitYm: patch.visitYm === undefined ? book.visitYm : patch.visitYm,
    category: patch.category ?? book.category,
    description: patch.description?.trim() ?? book.description,
    coverPhotoId: patch.coverPhotoId === undefined ? book.coverPhotoId : patch.coverPhotoId,
    location: patch.locationAddress === undefined ? JSON.stringify(book.locationAddress) : JSON.stringify(patch.locationAddress),
  };
  db.prepare(
    `UPDATE books SET title = :title, visit_ym = :visitYm, category = :category, description = :description,
       cover_photo_id = :coverPhotoId, location_address_json = :location, updated_at = :t
     WHERE id = :id`,
  ).run({ ...next, location: next.location === 'null' ? null : next.location, t: nowIso(), id });
  return getBook(db, id)!;
}

/** 문헌철 좌표를 직접 넣기 / 지우기 (null) */
export function setBookGeo(db: Db, id: string, geo: { lat: number; lng: number } | null): Book {
  if (!getBook(db, id)) throw new BookNotFoundError(id);
  db.prepare('UPDATE books SET geo_lat = ?, geo_lng = ?, updated_at = ? WHERE id = ?').run(geo?.lat ?? null, geo?.lng ?? null, nowIso(), id);
  return getBook(db, id)!;
}

/**
 * 책과 그 안의 사진을 모두 지운다 (사진 파일 포함).
 * 돌려주는 값: 함께 지운 사진 수
 */
export function deleteBook(db: Db, dataDir: string, id: string): number {
  if (!getBook(db, id)) throw new BookNotFoundError(id);
  const photos = db.prepare('SELECT id, object_key FROM archive_photos WHERE book_id = ?').all(id) as Row[];
  transaction(db, () => {
    db.prepare('DELETE FROM books WHERE id = ?').run(id);
  });
  // 데이터베이스에서 지운 뒤 파일 정리 (파일 정리가 실패해도 기록은 이미 지워짐 → 다음 정리 때 처리)
  for (const p of photos) {
    fs.rmSync(path.join(dataDir, p.object_key as string), { force: true });
    fs.rmSync(path.join(dataDir, thumbKeyOf(p.id as string)), { force: true });
  }
  fs.rmSync(path.join(dataDir, 'images', id), { recursive: true, force: true });
  fs.rmSync(path.join(dataDir, 'audio', id), { recursive: true, force: true });
  return photos.length;
}

/** 책에 든 사진 수 (삭제 확인 창용) */
export function countPhotosInBook(db: Db, id: string): number {
  return Number((db.prepare('SELECT COUNT(*) AS n FROM archive_photos WHERE book_id = ?').get(id) as Row).n);
}
