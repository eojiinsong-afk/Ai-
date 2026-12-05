/**
 * 다시 분석하기
 *  - 실패한 사진 모두 재시도: 실패한 사진만 대기로 돌리고 대기열을 깨운다 (완료된 사진은 그대로)
 *  - 이 사진 다시 분석: 완료된 사진도 사용자가 직접 누르면 다시 분석한다
 *    (손으로 고친 태그를 덮어쓰기 전 확인은 2단계 화면에서 받는다)
 */
import type { Db } from '../db/db';
import { getPhoto, markAnalysisPending, PhotoNotFoundError, requeueFailed } from '../db/repo/photos';

/** 대기열을 깨울 수 있는 것 (대기열이 꺼져 있으면 null 도 됨) */
export interface Wakeable {
  wake(): void;
}

/** 실패한 사진 모두 재시도 (bookId 를 주면 그 책만). 돌려주는 값: 다시 대기로 옮긴 수 */
export function retryFailed(db: Db, queue: Wakeable | null, bookId?: string): number {
  const n = requeueFailed(db, bookId);
  if (n > 0) queue?.wake();
  return n;
}

/** 사진 한 장 다시 분석. 이미 분석 중이면 아무것도 하지 않는다 (false) */
export function reanalyzePhoto(db: Db, queue: Wakeable | null, photoId: string): boolean {
  const p = getPhoto(db, photoId);
  if (!p) throw new PhotoNotFoundError(photoId);
  if (p.analysisStatus === 'processing' || p.analysisStatus === 'pending') return false;
  markAnalysisPending(db, photoId);
  queue?.wake();
  return true;
}
