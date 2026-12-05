import { create } from 'zustand';
import { type CrateDomain, type CrateView, readPref, safeStorage } from './crate';

const VIEW_KEY = 'far.crate.view';
const DOMAIN_KEY = 'far.crate.domain';

const save = (key: string, value: string) => {
  try {
    safeStorage()?.setItem(key, value);
  } catch {
    /* 저장 못 해도 이번 화면에서는 바뀐다 */
  }
};

/** 01 CRATE 보기 설정. view·domain 은 기억하고, 들린 레코드는 이번 창에서만 기억 (TRACKS 갔다 와도 그 자리) */
export const useCratePrefs = create<{
  view: CrateView;
  domain: CrateDomain;
  focusId: string | null;
  setView: (v: CrateView) => void;
  setDomain: (d: CrateDomain) => void;
  setFocusId: (id: string | null) => void;
}>((set) => ({
  view: readPref<CrateView>(VIEW_KEY, ['crate', 'grid'], 'crate'),
  domain: readPref<CrateDomain>(DOMAIN_KEY, ['all', 'arch', 'exh'], 'all'),
  focusId: null,
  setView: (view) => {
    save(VIEW_KEY, view);
    set({ view });
  },
  setDomain: (domain) => {
    save(DOMAIN_KEY, domain);
    set({ domain });
  },
  setFocusId: (focusId) => set({ focusId }),
}));
