/**
 * 지금 스캔(분석) 차례의 상태 — 진행 수, 방금 끝난 사진의 태그, 완료 알림, 따라가기(FOLLOW) 스위치.
 * 실시간 소식(live.ts)이 queue 이벤트를 넘겨 주면 여기서 센다.
 */
import { create } from 'zustand';
import type { Photo } from './api';
import { safeStorage } from './prefs';
import { type ScanEvent, type ScanSession, type ScanSummary, stepSession } from './scan-session';
import { play } from './sound';

export const FOLLOW_KEY = 'far.scan.follow';

interface ScanState {
  session: ScanSession | null;
  /** 방금 분석을 마친 사진 — 모니터가 잠깐 결과 태그를 상자 이름표로 보여 준다 */
  lastDone: { photoId: string; tags: string[]; title: string; at: number } | null;
  /** 완료 알림 배너 */
  banner: (ScanSummary & { at: number }) | null;
  /** 분석 중일 때 옆 패널이 스캔 중인 사진을 따라갈지 */
  follow: boolean;
  setFollow: (on: boolean) => void;
  dismiss: () => void;
  feed: (e: ScanEvent, photo?: Photo) => void;
}

export const useScan = create<ScanState>((set, get) => ({
  session: null,
  lastDone: null,
  banner: null,
  follow: (() => {
    try {
      return safeStorage()?.getItem(FOLLOW_KEY) !== 'off';
    } catch {
      return true;
    }
  })(),
  setFollow: (follow) => {
    try {
      safeStorage()?.setItem(FOLLOW_KEY, follow ? 'on' : 'off');
    } catch {
      /* 이번 화면에서만 */
    }
    set({ follow });
  },
  dismiss: () => set({ banner: null }),
  feed: (e, photo) => {
    const now = Date.now();
    const { session, finished } = stepSession(get().session, e, now);
    const patch: Partial<ScanState> = { session };
    if (e.type === 'done' && photo) patch.lastDone = { photoId: photo.id, tags: [...photo.tags, ...photo.extraTags].slice(0, 6), title: photo.title, at: now };
    if (e.type === 'started') play('lock');
    if (e.type === 'done') play('confirm');
    if (finished) {
      patch.banner = { ...finished, at: now };
      play('complete', true);
    }
    set(patch);
  },
}));
