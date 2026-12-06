/** 화면 설정을 브라우저에 기억하기 + 분야(ALL / ARCH / EXH) 필터 */

export type DomainFilter = 'all' | 'arch' | 'exh';

interface ProjectLike {
  category: '건축' | '전시' | null;
}

/** ALL / ARCH / EXH: 프로젝트(폴더)의 분야로 나눈다 */
export function filterProjects<T extends ProjectLike>(books: readonly T[], domain: DomainFilter): T[] {
  if (domain === 'all') return [...books];
  const want = domain === 'arch' ? '건축' : '전시';
  return books.filter((b) => b.category === want);
}

/** 기억해 둔 값 읽기 — 허락된 값이 아니면 기본값 */
export function readPref<T extends string>(key: string, allowed: readonly T[], fallback: T, storage: Pick<Storage, 'getItem'> | null = safeStorage()): T {
  try {
    const v = storage?.getItem(key);
    return v && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}

export function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** 저장 못 해도 이번 화면에서는 바뀐다 */
export function savePref(key: string, value: string) {
  try {
    safeStorage()?.setItem(key, value);
  } catch {
    /* 무시 */
  }
}
