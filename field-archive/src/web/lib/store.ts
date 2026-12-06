/** 화면 전체가 함께 쓰는 상태: 검색 조건, 열린 사진, 알림, 실시간 분석 현황 */
import { create } from 'zustand';
import type { Domain } from './api';

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error';
}

export interface Confirm {
  title: string;
  body?: string;
  actions: Array<{ label: string; value: string; kind?: 'primary' | 'danger' | 'ghost' }>;
  resolve: (value: string | null) => void;
}

interface UiState {
  // 검색
  q: string;
  tags: string[];
  domain: Domain | null;
  /** 책 안에서 검색할 때 그 책만 */
  scopeBookId: string | null;
  setQ: (q: string) => void;
  toggleTag: (tag: string) => void;
  setDomain: (d: Domain | null) => void;
  setScope: (id: string | null) => void;
  clearSearch: () => void;

  // 사진 자세히
  openPhotoId: string | null;
  openPhoto: (id: string | null) => void;

  // 실시간 분석
  analyzing: { photoId: string; filename: string; remaining: number } | null;
  /** 방금 분석이 끝난 사진 (칩 차오르는 효과) */
  justDone: Record<string, number>;
  setAnalyzing: (a: UiState['analyzing']) => void;
  markDone: (id: string) => void;

  // 서재에 폴더 없이 놓은 사진 (책 이름을 물어보는 중)
  loose: { files: File[]; skipped: number; suggestion: string } | null;
  setLoose: (l: UiState['loose']) => void;
  /** 방금 폴더를 놓은 레코드 — 그 검토 화면은 '사진 더미'로 먼저 보여 준다 */
  pileFor: string | null;
  setPileFor: (id: string | null) => void;

  // 알림·확인
  toasts: Toast[];
  toast: (text: string, kind?: Toast['kind']) => void;
  confirm: Confirm | null;
  ask: (c: Omit<Confirm, 'resolve'>) => Promise<string | null>;
  closeConfirm: (value: string | null) => void;
}

let toastSeq = 0;

export const useUi = create<UiState>((set, get) => ({
  q: '',
  tags: [],
  domain: null,
  scopeBookId: null,
  setQ: (q) => set({ q }),
  toggleTag: (tag) => set((s) => ({ tags: s.tags.includes(tag) ? s.tags.filter((t) => t !== tag) : [...s.tags, tag] })),
  setDomain: (domain) => set({ domain }),
  setScope: (scopeBookId) => set({ scopeBookId }),
  clearSearch: () => set({ q: '', tags: [], domain: null, scopeBookId: null }),

  openPhotoId: null,
  openPhoto: (openPhotoId) => set({ openPhotoId }),

  analyzing: null,
  justDone: {},
  setAnalyzing: (analyzing) => set({ analyzing }),
  markDone: (id) => {
    set((s) => ({ justDone: { ...s.justDone, [id]: Date.now() } }));
    setTimeout(() => {
      set((s) => {
        const next = { ...s.justDone };
        delete next[id];
        return { justDone: next };
      });
    }, 2500);
  },

  loose: null,
  setLoose: (loose) => set({ loose }),
  pileFor: null,
  setPileFor: (pileFor) => set({ pileFor }),

  toasts: [],
  toast: (text, kind = 'info') => {
    const id = ++toastSeq;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, text, kind }] }));
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), kind === 'error' ? 6500 : 3800);
  },
  confirm: null,
  ask: (c) =>
    new Promise((resolve) => {
      get().confirm?.resolve(null);
      set({ confirm: { ...c, resolve } });
    }),
  closeConfirm: (value) => {
    get().confirm?.resolve(value);
    set({ confirm: null });
  },
}));

export const searchActive = (s: Pick<UiState, 'q' | 'tags' | 'domain'>) => s.q.trim() !== '' || s.tags.length > 0 || s.domain !== null;

/** 오류를 알림으로 */
export const showError = (err: unknown) => {
  console.error(err);
  useUi.getState().toast((err as Error).message ?? String(err), 'error');
};
