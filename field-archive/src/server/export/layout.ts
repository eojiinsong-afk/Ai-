/**
 * 공유 PDF 의 짜임 — 화면·파일과 떨어진 계산만 (시험하기 쉽게).
 *  · 트레이 순서대로 레코드(장소)별 묶음
 *  · 레코드가 2곳 이상일 때만 차례 페이지, 칸막이(마이크로피시 서지 카드)는 문헌철마다
 *  · 1/2/4장씩 페이지 나누기
 *  · 작품 캡션 글 → 작가 · 작품명 · 연도
 *  · 저장 파일 이름
 */

export type PerPage = 1 | 2 | 4;
export const PER_PAGE: readonly PerPage[] = [1, 2, 4];
export type PdfTheme = 'light' | 'dark';

export interface RecordGroup<P> {
  bookId: string;
  photos: P[];
}

/** 트레이 순서를 지키며 레코드별로 묶는다 (레코드 순서 = 그 레코드 사진이 처음 나온 순서) */
export function groupByRecord<P extends { bookId: string }>(photos: readonly P[]): RecordGroup<P>[] {
  const groups = new Map<string, RecordGroup<P>>();
  for (const p of photos) {
    let g = groups.get(p.bookId);
    if (!g) groups.set(p.bookId, (g = { bookId: p.bookId, photos: [] }));
    g.photos.push(p);
  }
  return [...groups.values()];
}

/** n장씩 자르기 */
export function chunk<T>(list: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export type PagePlan<P> =
  | { kind: 'cover' }
  | { kind: 'contents' }
  | { kind: 'divider'; group: number }
  | { kind: 'photos'; group: number; photos: P[]; first: number };

/**
 * 페이지 순서: 표지 → (2곳 이상이면) 차례 → [ 서지 카드 → 도판 페이지들 ] × 문헌철
 * first = 그 페이지 첫 사진이 레코드 안에서 몇 번째인지 (TRK 번호용, 0부터)
 */
export function planPages<P>(groups: readonly RecordGroup<P>[], perPage: PerPage): PagePlan<P>[] {
  const multi = groups.length > 1;
  const pages: PagePlan<P>[] = [{ kind: 'cover' }];
  if (multi) pages.push({ kind: 'contents' });
  groups.forEach((g, gi) => {
    pages.push({ kind: 'divider', group: gi });
    chunk(g.photos, perPage).forEach((photos, ci) => pages.push({ kind: 'photos', group: gi, photos, first: ci * perPage }));
  });
  return pages;
}

/** 차례에 적을 각 레코드의 시작 페이지 (1부터) */
export function groupStartPages<P>(pages: readonly PagePlan<P>[]): number[] {
  const out: number[] = [];
  pages.forEach((p, i) => {
    if ((p.kind === 'divider' || p.kind === 'photos') && out[p.group] === undefined) out[p.group] = i + 1;
  });
  return out;
}

export interface ArtworkInfo {
  artist: string | null;
  work: string | null;
  year: string | null;
  /** 나눌 수 없을 때 캡션 글 그대로 */
  raw: string;
}

/**
 * 작품 캡션 요약 → 작가 · 작품명 · 연도.
 * AI 는 "작가, 작품명 (연도)" 꼴로 적는다 (전시 지시문). 꼴이 다르면 raw 만 쓴다.
 */
export function parseCaption(summary: string): ArtworkInfo {
  const raw = summary.replace(/\s+/g, ' ').trim();
  const info: ArtworkInfo = { artist: null, work: null, year: null, raw };
  if (!raw) return info;
  let rest = raw;
  const y = /[(（]\s*((?:19|20)\d{2}(?:\s*[-–~]\s*(?:19|20)?\d{2,4})?)\s*[)）]\s*$/.exec(rest) ?? /,\s*((?:19|20)\d{2})\s*$/.exec(rest);
  if (y) {
    info.year = y[1]!.replace(/\s+/g, '');
    rest = rest.slice(0, y.index).trim().replace(/,$/, '').trim();
  }
  const comma = rest.indexOf(',');
  if (comma > 0) {
    info.artist = rest.slice(0, comma).trim() || null;
    info.work = rest.slice(comma + 1).trim().replace(/^[「『<《"']|[」』>》"']$/g, '') || null;
  } else if (info.year) {
    info.work = rest || null;
  }
  return info;
}

/** 저장 파일 이름: 2026-12-05_노출콘크리트_공간사옥외2.pdf (맥·윈도에서 안전한 글자만) */
export function exportFileName(title: string, date: Date): string {
  const d = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const safe = title
    .normalize('NFC')
    .replace(/[—–·•,]+/g, '_')
    .replace(/[\\/:*?"<>|#%{}^~[\]`'.]+/g, '')
    .replace(/\s+/g, '')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 60);
  return `${d}_${safe || 'FIELD-ARCHIVE'}.pdf`;
}

/** 같은 이름이 있으면 -2, -3 … */
export function uniqueName(name: string, exists: (n: string) => boolean): string {
  if (!exists(name)) return name;
  const base = name.replace(/\.pdf$/i, '');
  for (let i = 2; ; i++) {
    const n = `${base}-${i}.pdf`;
    if (!exists(n)) return n;
  }
}

/** 방문 연월 범위: '2024.03 — 2026.05' */
export function periodOf(yms: ReadonlyArray<string | null>): string {
  const list = yms.filter((v): v is string => !!v).sort();
  if (!list.length) return 'UNDATED';
  return list[0] === list[list.length - 1] ? list[0]! : `${list[0]} — ${list[list.length - 1]}`;
}
