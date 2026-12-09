/**
 * 14단계: [키 설정] 창 열고 닫기.
 * 카카오 키를 바꾸면 지도 스크립트를 새로 받아야 해서 화면을 새로 고친다 → 새로 고친 뒤에도 창을 다시 열어
 * 저장 결과와 지도 불러오기 결과(성공·실패 이유)를 보여 준다 (sessionStorage).
 */
import { create } from 'zustand';

const REOPEN = 'far.keys.reopen';
const ASKED = 'far.keys.asked';

export interface KeysNotice {
  /** 저장 결과 한 줄들 */
  lines: Array<{ ok: boolean; text: string }>;
  /** 저장할 때 Google 에 물어본 결과 (새로 고친 뒤에도 배지에 그대로) */
  gemini?: { ok: boolean; message: string } | null;
  at: number;
}

interface KeysUi {
  open: boolean;
  notice: KeysNotice | null;
  show: () => void;
  close: () => void;
  setNotice: (n: KeysNotice | null) => void;
}

export const useKeys = create<KeysUi>((set) => ({
  open: false,
  notice: null,
  show: () => set({ open: true }),
  close: () => set({ open: false, notice: null }),
  setNotice: (notice) => set({ notice }),
}));

/** 새로 고친 뒤 다시 열기 */
export function reloadAndReopen(notice: KeysNotice) {
  try {
    sessionStorage.setItem(REOPEN, JSON.stringify(notice));
  } catch {
    /* 저장 못 해도 새로 고침은 한다 */
  }
  window.location.reload();
}

/** 앱이 켜질 때 한 번: 새로 고치기 전에 열려 있었으면 결과와 함께 다시 연다 */
export function takeReopen(): KeysNotice | null {
  try {
    const raw = sessionStorage.getItem(REOPEN);
    if (!raw) return null;
    sessionStorage.removeItem(REOPEN);
    const n = JSON.parse(raw) as KeysNotice;
    return Date.now() - n.at < 60_000 ? n : null;
  } catch {
    return null;
  }
}

/** Gemini 키가 없을 때 이 창(탭)에서 한 번만 저절로 연다 */
export function shouldAutoAsk(): boolean {
  try {
    if (sessionStorage.getItem(ASKED)) return false;
    sessionStorage.setItem(ASKED, '1');
    return true;
  } catch {
    return true;
  }
}
