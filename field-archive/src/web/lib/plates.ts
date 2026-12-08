import type { Photo } from './api';

/** 검색 결과(최근 촬영 먼저)를 문헌철 안 순서(촬영 시각 오름차순, 시각 없는 것은 뒤)로 */
export function platesOf(items: readonly Photo[]): Map<string, Photo[]> {
  const m = new Map<string, Photo[]>();
  for (const p of [...items].reverse()) {
    const list = m.get(p.bookId);
    if (list) list.push(p);
    else m.set(p.bookId, [p]);
  }
  for (const list of m.values()) list.sort((a, b) => Number(a.capturedAt === null) - Number(b.capturedAt === null));
  return m;
}

