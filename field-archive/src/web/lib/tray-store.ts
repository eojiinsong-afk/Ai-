import { create } from 'zustand';
import type { PdfTheme, PerPage } from '../../server/export/layout';
import { api, type PdfOrientation, type Photo } from './api';
import { safeStorage } from './prefs';
import { showError, useUi } from './store';
import { addEntries, addKeywords, moveEntry, moveGroup, removeIds, type TrayEntry } from './tray';

const KEY = 'far.tray';

export interface ExportDone {
  file: string;
  url: string;
  bytes: number;
  pages: number;
  records: number;
  tracks: number;
  title: string;
  /** 공유 창(AirDrop)에 넘길 파일 — 만들자마자 미리 받아 둔다 (Safari 는 누른 순간에만 공유 창을 연다) */
  share: File | null;
}

interface Saved {
  entries: TrayEntry[];
  keywords: string[];
  customTitle: string | null;
  perPage: PerPage;
  theme: PdfTheme;
  /** A4 세로 · 가로 */
  orientation: PdfOrientation;
}

interface TrayState extends Saved {
  open: boolean;
  busy: boolean;
  done: ExportDone | null;
  setOpen: (open: boolean) => void;
  /** 사진 담기. words = 그때 검색어 (표지 제목용) */
  addPhotos: (photos: readonly Photo[], words?: readonly string[]) => void;
  /** 레코드 전체 담기 */
  addRecords: (bookIds: readonly string[], words?: readonly string[]) => Promise<void>;
  toggle: (photo: Photo) => void;
  remove: (ids: readonly string[]) => void;
  removeGroup: (bookId: string) => void;
  move: (id: string, targetId: string) => void;
  moveGroup: (bookId: string, dir: -1 | 1) => void;
  removeKeyword: (word: string) => void;
  setTitle: (title: string | null) => void;
  setPerPage: (n: PerPage) => void;
  setTheme: (t: PdfTheme) => void;
  setOrientation: (o: PdfOrientation) => void;
  clear: () => void;
  /** 사진이 지워졌을 때 등 */
  prune: (keep: (e: TrayEntry) => boolean) => void;
  patch: (photo: Photo) => void;
  /** 만든 PDF (실패·빈 바구니면 null) */
  makePdf: (title: string) => Promise<ExportDone | null>;
  closeDone: () => void;
}

const DEFAULTS: Saved = { entries: [], keywords: [], customTitle: null, perPage: 2, theme: 'light', orientation: 'portrait' };

function load(): Saved {
  try {
    const raw = safeStorage()?.getItem(KEY);
    if (!raw) return DEFAULTS;
    const v = JSON.parse(raw) as Partial<Saved>;
    return {
      entries: Array.isArray(v.entries) ? v.entries.filter((e) => e && typeof e.id === 'string' && typeof e.bookId === 'string') : [],
      keywords: Array.isArray(v.keywords) ? v.keywords.map(String) : [],
      customTitle: typeof v.customTitle === 'string' ? v.customTitle : null,
      perPage: v.perPage === 1 || v.perPage === 4 ? v.perPage : 2,
      theme: v.theme === 'dark' ? 'dark' : 'light',
      orientation: v.orientation === 'landscape' ? 'landscape' : 'portrait',
    };
  } catch {
    return DEFAULTS;
  }
}

export const toEntry = (p: Photo): TrayEntry => ({ id: p.id, bookId: p.bookId, thumbKey: p.thumbKey, title: p.title, filename: p.filename });

const report = (added: number, skipped: number) => {
  const ui = useUi.getState();
  if (added === 0) ui.toast(skipped ? `이미 출력 바구니에 있는 사진입니다 (${skipped}장)` : '담을 사진이 없습니다');
  else ui.toast(`+${added}장 → 출력 바구니${skipped ? ` · 이미 있던 ${skipped}장은 건너뜀` : ''}`);
};

/** 공유 트레이 — 화면을 옮기거나 다시 검색해도, 새로고침해도 남는다 */
export const useTray = create<TrayState>((set, get) => ({
  ...load(),
  open: false,
  busy: false,
  done: null,
  setOpen: (open) => set({ open }),
  addPhotos: (photos, words = []) => {
    const r = addEntries(get().entries, photos.map(toEntry));
    set({ entries: r.list, keywords: r.added ? addKeywords(get().keywords, words) : get().keywords });
    report(r.added, r.skipped);
  },
  addRecords: async (bookIds, words = []) => {
    try {
      const details = await Promise.all([...new Set(bookIds)].map((id) => api.book(id)));
      const photos = details.flatMap((d) => d.photos);
      const r = addEntries(get().entries, photos.map(toEntry));
      set({ entries: r.list, keywords: r.added ? addKeywords(get().keywords, words) : get().keywords });
      report(r.added, r.skipped);
    } catch (err) {
      showError(err);
    }
  },
  toggle: (photo) => {
    if (get().entries.some((e) => e.id === photo.id)) set({ entries: removeIds(get().entries, [photo.id]) });
    else get().addPhotos([photo]);
  },
  remove: (ids) => set({ entries: removeIds(get().entries, ids) }),
  removeGroup: (bookId) => set({ entries: get().entries.filter((e) => e.bookId !== bookId) }),
  move: (id, targetId) => set({ entries: moveEntry(get().entries, id, targetId) }),
  moveGroup: (bookId, dir) => set({ entries: moveGroup(get().entries, bookId, dir) }),
  removeKeyword: (word) => set({ keywords: get().keywords.filter((k) => k !== word) }),
  setTitle: (title) => set({ customTitle: title }),
  setPerPage: (perPage) => set({ perPage }),
  setTheme: (theme) => set({ theme }),
  setOrientation: (orientation) => set({ orientation }),
  clear: () => set({ entries: [], keywords: [], customTitle: null, open: false }),
  prune: (keep) => {
    const entries = get().entries.filter(keep);
    if (entries.length !== get().entries.length) set({ entries });
  },
  patch: (photo) => {
    const cur = get().entries;
    const i = cur.findIndex((e) => e.id === photo.id);
    if (i < 0) return;
    const e = cur[i]!;
    if (e.title === photo.title && e.thumbKey === photo.thumbKey) return;
    const entries = [...cur];
    entries[i] = toEntry(photo);
    set({ entries });
  },
  makePdf: async (title) => {
    const s = get();
    if (!s.entries.length || s.busy) return null;
    set({ busy: true });
    try {
      const r = await api.makeExport({ photoIds: s.entries.map((e) => e.id), title, keywords: s.keywords, perPage: s.perPage, theme: s.theme, orientation: s.orientation });
      if (r.missing.length) {
        set({ entries: removeIds(get().entries, r.missing) });
        useUi.getState().toast(`지워진 사진 ${r.missing.length}장은 빼고 만들었습니다`);
      }
      let share: File | null = null;
      try {
        const blob = await (await fetch(r.url)).blob();
        const file = new File([blob], r.file, { type: 'application/pdf' });
        if (typeof navigator !== 'undefined' && navigator.canShare?.({ files: [file] })) share = file;
      } catch {
        /* 공유 창 없이 Finder·열기만 */
      }
      const done = { ...r, share };
      set({ done });
      return done;
    } catch (err) {
      showError(err);
      return null;
    } finally {
      set({ busy: false });
    }
  },
  closeDone: () => set({ done: null }),
}));

// 고를 때마다 저장 (열림·진행 상태는 빼고)
useTray.subscribe((s, prev) => {
  if (s.entries === prev.entries && s.keywords === prev.keywords && s.customTitle === prev.customTitle && s.perPage === prev.perPage && s.theme === prev.theme && s.orientation === prev.orientation) return;
  try {
    const saved: Saved = { entries: s.entries, keywords: s.keywords, customTitle: s.customTitle, perPage: s.perPage, theme: s.theme, orientation: s.orientation };
    safeStorage()?.setItem(KEY, JSON.stringify(saved));
  } catch {
    /* 저장 못 해도 이번 창에서는 유지 */
  }
});
