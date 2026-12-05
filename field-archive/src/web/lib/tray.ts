/**
 * 공유 트레이 계산 — 담기(중복 빼기) · 빼기 · 레코드별 묶기 · 순서 바꾸기 · 표지 제목.
 * 화면과 떨어져 있어 시험하기 쉽다. 순서는 늘 "레코드 묶음 순서 → 묶음 안 사진 순서" 로 정리해 둔다.
 */

export interface TrayEntry {
  id: string;
  bookId: string;
  thumbKey: string;
  title: string;
  filename: string;
}

export interface TrayGroup {
  bookId: string;
  entries: TrayEntry[];
}

/** 레코드가 처음 나온 순서대로 묶는다 */
export function groupEntries(list: readonly TrayEntry[]): TrayGroup[] {
  const map = new Map<string, TrayGroup>();
  for (const e of list) {
    let g = map.get(e.bookId);
    if (!g) map.set(e.bookId, (g = { bookId: e.bookId, entries: [] }));
    g.entries.push(e);
  }
  return [...map.values()];
}

const flatten = (groups: readonly TrayGroup[]) => groups.flatMap((g) => g.entries);

/** 담기: 이미 있는 사진은 건너뛰고, 같은 레코드 사진은 그 묶음 끝에 붙는다 */
export function addEntries(list: readonly TrayEntry[], incoming: readonly TrayEntry[]): { list: TrayEntry[]; added: number; skipped: number } {
  const have = new Set(list.map((e) => e.id));
  const fresh: TrayEntry[] = [];
  for (const e of incoming) {
    if (have.has(e.id)) continue;
    have.add(e.id);
    fresh.push(e);
  }
  return { list: flatten(groupEntries([...list, ...fresh])), added: fresh.length, skipped: incoming.length - fresh.length };
}

export const removeIds = (list: readonly TrayEntry[], ids: Iterable<string>) => {
  const drop = new Set(ids);
  return list.filter((e) => !drop.has(e.id));
};

/** 끌어다 놓기: id 를 target 자리로 (같은 레코드 안에서만) */
export function moveEntry(list: readonly TrayEntry[], id: string, targetId: string): TrayEntry[] {
  const from = list.findIndex((e) => e.id === id);
  const to = list.findIndex((e) => e.id === targetId);
  if (from < 0 || to < 0 || from === to || list[from]!.bookId !== list[to]!.bookId) return [...list];
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

/** 레코드 묶음을 위(-1)·아래(+1)로 */
export function moveGroup(list: readonly TrayEntry[], bookId: string, dir: -1 | 1): TrayEntry[] {
  const groups = groupEntries(list);
  const i = groups.findIndex((g) => g.bookId === bookId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= groups.length) return [...list];
  [groups[i], groups[j]] = [groups[j]!, groups[i]!];
  return flatten(groups);
}

/** 검색어를 표지 제목용 낱말로 모은다 (중복 빼고 최대 6개) */
export function addKeywords(existing: readonly string[], words: readonly string[]): string[] {
  const out = [...existing];
  for (const w of words.map((x) => x.trim()).filter(Boolean)) if (!out.includes(w)) out.push(w);
  return out.slice(0, 6);
}

/**
 * 표지 제목 자동: "노출콘크리트 · 회랑 — 공간 사옥 외 2곳"
 *  · 키워드는 앞의 2개, 장소는 첫 레코드 + 나머지 수
 *  · 키워드가 없으면 장소만
 */
export function autoTitle(keywords: readonly string[], places: readonly string[]): string {
  const kw = keywords.slice(0, 2).join(' · ');
  const place = places.length === 0 ? '' : places.length === 1 ? places[0]! : `${places[0]} 외 ${places.length - 1}곳`;
  if (kw && place) return `${kw} — ${place}`;
  return kw || place || 'FIELD ARCHIVE SHARE';
}

/** 1.2MB · 840KB */
export function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)}MB`;
  return `${Math.max(1, Math.round(n / 1024))}KB`;
}
