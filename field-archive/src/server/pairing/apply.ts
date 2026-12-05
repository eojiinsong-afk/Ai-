/**
 * 책 하나의 작품-캡션 짝을 다시 계산해 저장한다.
 * 사진 분석이 끝났을 때, 작품캡션 태그를 붙이거나 지웠을 때, 사진을 지웠을 때 부른다. (사진 수백 장도 몇 밀리초)
 */
import { type Db, transaction } from '../db/db';
import { getPhoto, listPhotosInBook, type Photo, setPairedCaption } from '../db/repo/photos';
import { computeCaptionPairs, isCaption } from './caption-pairing';

export interface RepairResult {
  /** 짝이 바뀐 사진 수 */
  changed: number;
  /** 지금 짝이 있는 작품 사진 수 */
  paired: number;
}

export function repairBook(db: Db, bookId: string, windowSec: number): RepairResult {
  return transaction(db, () => {
    const photos = listPhotosInBook(db, bookId);
    const pairs = computeCaptionPairs(photos, windowSec);
    let changed = 0;
    for (const p of photos) {
      if (!pairs.has(p.id)) continue;
      const next = pairs.get(p.id) ?? null;
      if (next !== p.pairedCaptionPhotoId) {
        setPairedCaption(db, p.id, next);
        changed++;
      }
    }
    const paired = photos.filter((p) => (pairs.has(p.id) ? pairs.get(p.id) : p.pairedCaptionPhotoId)).length;
    return { changed, paired };
  });
}

/** 사진의 태그가 바뀐 뒤 (작품캡션 태그를 붙이거나 지운 경우 등) — 그 책을 다시 계산 */
export function repairAfterPhotoChange(db: Db, photoId: string, windowSec: number): RepairResult | null {
  const p = getPhoto(db, photoId);
  return p ? repairBook(db, p.bookId, windowSec) : null;
}

/** 화면·PDF 에 쓸 캡션 요약: 캡션 사진의 제목, 없으면 사진 속 글자의 첫 줄 */
export function captionSummary(caption: Pick<Photo, 'title' | 'ocrText'>): string {
  const title = caption.title.trim();
  if (title) return title;
  return caption.ocrText.split('\n').map((l) => l.trim()).find(Boolean) ?? '';
}

export interface CaptionPair {
  artwork: Photo;
  caption: Photo;
  summary: string;
  manual: boolean;
}

/** 책 안의 짝 목록 (작품 사진 촬영 순서대로) */
export function listCaptionPairs(db: Db, bookId: string): CaptionPair[] {
  const photos = listPhotosInBook(db, bookId);
  const byId = new Map(photos.map((p) => [p.id, p]));
  const out: CaptionPair[] = [];
  for (const p of photos) {
    if (!p.pairedCaptionPhotoId) continue;
    const caption = byId.get(p.pairedCaptionPhotoId);
    if (!caption) continue;
    out.push({ artwork: p, caption, summary: captionSummary(caption), manual: p.pairingManual });
  }
  return out;
}

export { isCaption };
