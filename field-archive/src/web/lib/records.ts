/**
 * 레코드(=책)·트랙(=사진) 화면에서 쓰는 작은 계산들. 화면과 떨어져 있어 시험하기 쉽다.
 * 저장소(DB)의 이름은 그대로 book/photo 이고, 화면에서만 RECORD/TRACK 으로 부른다.
 */
import type { AnalysisStatus } from '../../server/db/repo/photos';

export const pad = (n: number, width = 3) => String(n).padStart(width, '0');

interface RecordLike {
  id: string;
  visitYm: string | null;
  createdAt: string;
}

/** 레코드 번호: 최신 순서로 001, 002 … (정렬 버튼을 눌러도 번호는 그대로) */
export function recordNumbers(books: readonly RecordLike[]): Map<string, string> {
  return new Map(sortRecords(books, true).map((b, i) => [b.id, pad(i + 1)]));
}

/** 방문 연월 순서. 연월이 없는 레코드는 늘 뒤로 */
export function sortRecords<T extends RecordLike>(books: readonly T[], latestFirst: boolean): T[] {
  return [...books].sort((a, b) => {
    if (!a.visitYm !== !b.visitYm) return a.visitYm ? -1 : 1;
    const c = (a.visitYm ?? '').localeCompare(b.visitYm ?? '') || a.createdAt.localeCompare(b.createdAt);
    return latestFirst ? -c : c;
  });
}

export type TrackFilter = 'all' | 'arch' | 'exh' | 'analysis';

interface TrackLike {
  domain: '건축' | '전시' | null;
  analysisStatus: AnalysisStatus;
}

/** ALL / ARCH / EXH / ANALYZING 칸. 분야가 아직 없는 사진은 레코드 분야를 따른다 */
export function filterTracks<T extends TrackLike>(tracks: readonly T[], filter: TrackFilter, recordDomain: (t: T) => '건축' | '전시' | null = () => null): T[] {
  if (filter === 'all') return [...tracks];
  if (filter === 'analysis') return tracks.filter((t) => t.analysisStatus === 'pending' || t.analysisStatus === 'processing');
  const want = filter === 'arch' ? '건축' : '전시';
  return tracks.filter((t) => (t.domain ?? recordDomain(t)) === want);
}

export type TrackView = 'all' | 'folder';

/**
 * 폴더(레코드)별 보기: 사진을 레코드마다 묶는다. 사진 번호(index)는 전체 목록 순서 그대로 둔다.
 * 묶음 순서는 order(레코드 번호 등) 오름차순, 같으면 처음 나온 순서.
 */
export function groupTracksByRecord<T extends { bookId: string }>(tracks: readonly T[], order: (bookId: string) => string | number = () => 0) {
  const groups = new Map<string, Array<{ track: T; index: number }>>();
  tracks.forEach((track, i) => {
    const g = groups.get(track.bookId);
    if (g) g.push({ track, index: i + 1 });
    else groups.set(track.bookId, [{ track, index: i + 1 }]);
  });
  const seen = [...groups.keys()];
  return [...groups]
    .map(([bookId, items]) => ({ bookId, items }))
    .sort((a, b) => {
      const oa = order(a.bookId);
      const ob = order(b.bookId);
      return oa < ob ? -1 : oa > ob ? 1 : seen.indexOf(a.bookId) - seen.indexOf(b.bookId);
    });
}

/** 짧은 분야 표시 (카드 구석): ARCH / EXH */
export const kindLabel = (d: string | null | undefined) => (d === '전시' ? 'EXH' : d === '건축' ? 'ARCH' : '—');
/** 긴 분야 표시 (조사서): ARCHITECTURE / EXHIBITION */
export const domainWord = (d: string | null | undefined) => (d === '전시' ? 'EXHIBITION' : d === '건축' ? 'ARCHITECTURE' : 'UNCLASSIFIED');

/** 카드 오른쪽 아래 상태 글자 */
export function trackStatus(p: { analysisStatus: AnalysisStatus; edited: boolean }): string {
  switch (p.analysisStatus) {
    case 'processing':
      return 'SCANNING';
    case 'pending':
      return 'QUEUED';
    case 'failed':
      return 'FAILED';
    default:
      return p.edited ? 'EDITED' : 'VERIFIED';
  }
}

/** 'YYYY-MM-DDTHH:mm:ss' → '2026.03.18 / 14:32' */
export function stamp(capturedAt: string | null): string {
  const m = capturedAt && /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(capturedAt);
  return m ? `${m[1]}.${m[2]}.${m[3]} / ${m[4]}:${m[5]}` : '';
}

/** 분석 진행: 끝난 장수 / 전체, 막대 비율 */
export function queueProgress(c: Record<AnalysisStatus, number> | undefined): { done: number; total: number; ratio: number; busy: boolean } {
  if (!c) return { done: 0, total: 0, ratio: 0, busy: false };
  const total = c.pending + c.processing + c.done + c.failed;
  const done = c.done + c.failed;
  return { done, total, ratio: total ? done / total : 0, busy: c.pending + c.processing > 0 };
}
