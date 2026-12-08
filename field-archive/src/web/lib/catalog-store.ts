/**
 * 분류 색인 띠 상태 — 고른 분류(거르기), 방금 새로 등재된 분류([NEW]), 아래 도장 알림.
 * 서버가 'class-registered' 를 보내면 newClasses 에 넣고 도장을 6초 보여 준다.
 */
import { create } from 'zustand';

interface CatalogState {
  /** null = 전체, '' = 미분류, 그 밖 = 분류명 */
  filter: string | null;
  setFilter: (f: string | null) => void;
  newClasses: Record<string, number>;
  stamp: { name: string; callNumber: string; at: number } | null;
  /** 통합 분석 중인 문헌철 */
  running: Record<string, boolean>;
  registered: (name: string, callNumber: string) => void;
  setRunning: (bookId: string, on: boolean) => void;
  clearStamp: () => void;
}

export const useCatalog = create<CatalogState>((set) => ({
  filter: null,
  setFilter: (filter) => set({ filter }),
  newClasses: {},
  stamp: null,
  running: {},
  registered: (name, callNumber) => {
    const at = Date.now();
    set((s) => ({ newClasses: { ...s.newClasses, [name]: at }, stamp: { name, callNumber, at } }));
    setTimeout(() => set((s) => (s.stamp?.at === at ? { stamp: null } : s)), 6500);
  },
  setRunning: (bookId, on) =>
    set((s) => {
      const running = { ...s.running };
      if (on) running[bookId] = true;
      else delete running[bookId];
      return { running };
    }),
  clearStamp: () => set({ stamp: null }),
}));

/** 문헌철이 지금 고른 분류에 드는지 */
export const inClass = (filter: string | null, className: string | null | undefined) =>
  filter === null ? true : filter === '' ? !className : className === filter;
