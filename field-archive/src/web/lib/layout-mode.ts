/**
 * 사이트 전체 보기 모드 — 다크모드 스위치처럼 위쪽 바에서 한 번에 바꾼다.
 *  PILE: 테이블 위에 흩어진 사진 더미 / GRID: 정돈된 격자
 * 고른 값은 브라우저에 기억한다 (far.layout).
 */
import { create } from 'zustand';

export type LayoutMode = 'pile' | 'grid';
export const LAYOUT_KEY = 'far.layout';
export const parseLayoutMode = (v: string | null | undefined): LayoutMode => (v === 'grid' ? 'grid' : 'pile');

const read = (): LayoutMode => {
  try {
    return parseLayoutMode(localStorage.getItem(LAYOUT_KEY));
  } catch {
    return 'pile';
  }
};

export const useLayoutMode = create<{ mode: LayoutMode; setMode: (m: LayoutMode) => void }>((set) => ({
  mode: typeof window === 'undefined' ? 'pile' : read(),
  setMode: (mode) => {
    try {
      localStorage.setItem(LAYOUT_KEY, mode);
    } catch {
      /* 이번 화면에서만 */
    }
    set({ mode });
  },
}));
