/** 13단계 작업대 공용 상태 — 지도에서 좌표를 찍을 서류철 */
import { create } from 'zustand';

interface WorkspaceState {
  /** 지도를 누르면 이 서류철의 좌표로 저장 (null = 찍기 꺼짐) */
  pickFor: string | null;
  setPickFor: (id: string | null) => void;
}

export const useWorkspace = create<WorkspaceState>((set) => ({
  pickFor: null,
  setPickFor: (pickFor) => set({ pickFor }),
}));
