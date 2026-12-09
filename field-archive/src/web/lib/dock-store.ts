/** 16단계: 떠 있는 포스트잇 묶음(검색 · 출력 바구니)의 접힘 상태 — 따로 접고 펴며, 다시 열어도 그대로 */
import { create } from 'zustand';
import { safeStorage } from './prefs';

const FOLD_KEY = 'far.dock.fold';

export type NoteName = 'search' | 'tray';

/** 화면 폭 (시험처럼 화면이 없으면 넓은 화면으로 친다) */
const view = () => (globalThis as { innerWidth?: number; innerHeight?: number });
const narrow = () => (view().innerWidth ?? 1440) < 700;

function loadFold(): Record<NoteName, boolean> {
  try {
    const v = JSON.parse(safeStorage()?.getItem(FOLD_KEY) ?? 'null') as Partial<Record<NoteName, unknown>> | null;
    if (v && typeof v.search === 'boolean' && typeof v.tray === 'boolean') return { search: v.search, tray: v.tray };
  } catch {
    /* 처음 상태 */
  }
  return { search: narrow(), tray: narrow() };
}

interface DockState {
  folded: Record<NoteName, boolean>;
  setFolded: (n: NoteName, v: boolean) => void;
}

export const useDock = create<DockState>((set, get) => ({
  folded: loadFold(),
  setFolded: (n, v) => {
    const folded = { ...get().folded, [n]: v };
    set({ folded });
    try {
      safeStorage()?.setItem(FOLD_KEY, JSON.stringify(folded));
    } catch {
      /* 이번 창에서만 */
    }
  },
}));

/** 포스트잇 하나의 접힘 상태 [접혔나, 바꾸기] */
export function useFoldState(n: NoteName): [boolean, (v: boolean) => void] {
  const folded = useDock((s) => s.folded[n]);
  const setFolded = useDock((s) => s.setFolded);
  return [folded, (v) => setFolded(n, v)];
}

/** 화면 밖으로 나가지 않게 (머리 한 줄은 늘 보이게) */
export const clampPos = (p: { x: number; y: number }, w = 280, h = 60, vw = view().innerWidth ?? 1440, vh = view().innerHeight ?? 900): { x: number; y: number } => ({
  x: Math.min(Math.max(0, p.x), Math.max(0, vw - w)),
  y: Math.min(Math.max(0, p.y), Math.max(0, vh - Math.min(h, 80))),
});
