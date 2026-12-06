import { create } from 'zustand';

/** 01 TABLE 에서 고른 프로젝트·사진 — 다른 화면에 갔다 와도 그대로 (이번 창에서만) */
export const useTableSelection = create<{
  projectId: string | null;
  photoId: string | null;
  select: (projectId: string | null, photoId?: string | null) => void;
}>((set) => ({
  projectId: null,
  photoId: null,
  select: (projectId, photoId = null) => set({ projectId, photoId }),
}));
