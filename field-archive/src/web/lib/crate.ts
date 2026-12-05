/**
 * 3D 레코드 상자(01 CRATE) 계산: 분야 필터, 연도 칸막이, 상자 안 순서와 각 장의 자리.
 * 화면과 떨어져 있어서 시험하기 쉽다.
 */

export type CrateDomain = 'all' | 'arch' | 'exh';
export type CrateView = 'crate' | 'grid';

interface RecordLike {
  id: string;
  visitYm: string | null;
  category: '건축' | '전시' | null;
}

/** ALL / ARCH / EXH: 레코드의 분야로 나눈다 */
export function filterRecords<T extends RecordLike>(books: readonly T[], domain: CrateDomain): T[] {
  if (domain === 'all') return [...books];
  const want = domain === 'arch' ? '건축' : '전시';
  return books.filter((b) => b.category === want);
}

/** 칸막이 이름: '2026.03' → '2026', 날짜가 없으면 'UNDATED' */
export const yearOf = (visitYm: string | null): string => (visitYm && /^\d{4}/.test(visitYm) ? visitYm.slice(0, 4) : 'UNDATED');

export interface YearSection {
  year: string;
  /** 이 연도 첫 레코드가 레코드 목록에서 몇 번째인지 (점프할 곳) */
  first: number;
  count: number;
}

/** 이미 정렬된 레코드를 연도 칸으로 나눈다. 같은 해가 떨어져 있어도 순서대로 각각 칸이 생긴다 */
export function yearSections(books: readonly Pick<RecordLike, 'visitYm'>[]): YearSection[] {
  const out: YearSection[] = [];
  books.forEach((b, i) => {
    const year = yearOf(b.visitYm);
    const last = out[out.length - 1];
    if (last && last.year === year) last.count++;
    else out.push({ year, first: i, count: 1 });
  });
  return out;
}

export type CrateSlot<T> = { kind: 'divider'; section: YearSection; at: number } | { kind: 'record'; book: T; index: number; at: number };

/** 상자 안 순서: 연도마다 칸막이 한 장, 그 뒤에 그 해의 레코드들. at = 상자 안 자리 번호 */
export function crateSlots<T extends Pick<RecordLike, 'visitYm'>>(books: readonly T[]): CrateSlot<T>[] {
  const slots: CrateSlot<T>[] = [];
  const sections = yearSections(books);
  for (const section of sections) {
    slots.push({ kind: 'divider', section, at: slots.length });
    for (let i = section.first; i < section.first + section.count; i++) slots.push({ kind: 'record', book: books[i]!, index: i, at: slots.length });
  }
  return slots;
}

/** 넘기기: 처음과 끝에서 멈춘다 */
export const clampIndex = (i: number, length: number) => (length <= 0 ? 0 : Math.min(length - 1, Math.max(0, i)));

/** 지금 들린 레코드가 어느 연도 칸인지 */
export function sectionAt(sections: readonly YearSection[], index: number): YearSection | null {
  return sections.find((s) => index >= s.first && index < s.first + s.count) ?? null;
}

export interface SlotPose {
  /** 화면에 그릴지 (너무 멀면 숨김) */
  visible: boolean;
  /** 지금 들린 장 */
  focused: boolean;
  /** 이미 넘긴 장 (앞으로 쓰러져 있음) */
  flipped: boolean;
  transform: string;
  opacity: number;
  zIndex: number;
}

const BEHIND = 8;
const FRONT = 3;

/**
 * 상자 안 한 장의 자세. d = (이 장의 자리) − (들린 레코드의 자리).
 *  d = 0 : 앞으로 들려 똑바로 선다
 *  d > 0 : 뒤에 꽂혀 있다 — 멀수록 위로 조금씩 올라가고 작아져서 윗단만 보인다
 *  d < 0 : 이미 넘긴 장 — 앞으로 쓰러져 아래로 빠진다
 * flat(터치 기기·동작 줄이기)이면 3D 없이 가로 줄로 늘어선다.
 */
export function slotPose(d: number, flat = false): SlotPose {
  if (flat) {
    return {
      visible: Math.abs(d) <= 4,
      focused: d === 0,
      flipped: d < 0,
      transform: `translate3d(${d * 104}%,0,0) scale(${d === 0 ? 1 : 0.86})`,
      opacity: d === 0 ? 1 : 0.55,
      zIndex: 100 - Math.abs(d),
    };
  }
  if (d === 0) return { visible: true, focused: true, flipped: false, transform: 'translate3d(0,-5%,40px) rotateX(0deg)', opacity: 1, zIndex: 500 };
  if (d > 0) {
    const n = Math.min(d, BEHIND + 1);
    return {
      visible: d <= BEHIND,
      focused: false,
      flipped: false,
      transform: `translate3d(0,${-4 - n * 7.4}%,${-n * 34}px) rotateX(${6 + Math.min(n, 4) * 1.5}deg)`,
      opacity: d > BEHIND - 2 ? 0.35 : 1,
      zIndex: 400 - n,
    };
  }
  const n = Math.min(-d, FRONT + 1);
  return {
    visible: -d <= FRONT,
    focused: false,
    flipped: true,
    transform: `translate3d(0,${14 + n * 6}%,${60 + n * 30}px) rotateX(${-62 - n * 6}deg)`,
    opacity: Math.max(0, 0.45 - n * 0.2),
    zIndex: 600 + n,
  };
}

/** 고른 보기·분야를 브라우저에 기억. 처음엔 3D CRATE / ALL */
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
