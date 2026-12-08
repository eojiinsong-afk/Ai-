/** 12단계 접수 화면에 모아 둔 사진 (아직 서버로 보내기 전) */
import { create } from 'zustand';
import { isUploadCandidate } from './folder-drop';

export interface IntakeFile {
  id: string;
  file: File;
  url: string | null;
}

const PREVIEW = /\.(jpe?g|png|webp|gif|avif)$/i;
let seq = 0;

interface IntakeState {
  files: IntakeFile[];
  skipped: number;
  /** 메모 (함께 놓은 .txt · .md 도 여기에 붙는다) */
  memo: string;
  setMemo: (m: string | ((prev: string) => string)) => void;
  add: (list: readonly File[]) => number;
  remove: (id: string) => void;
  clear: () => void;
}

export const useIntake = create<IntakeState>((set, get) => ({
  files: [],
  skipped: 0,
  memo: '',
  setMemo: (m) => set((s) => ({ memo: typeof m === 'function' ? m(s.memo) : m })),
  add: (list) => {
    const have = new Set(get().files.map((f) => `${f.file.name}:${f.file.size}`));
    const fresh: IntakeFile[] = [];
    let skipped = 0;
    for (const file of list) {
      if (!isUploadCandidate(file.name)) {
        skipped++;
        continue;
      }
      const k = `${file.name}:${file.size}`;
      if (have.has(k)) continue;
      have.add(k);
      fresh.push({ id: `i${++seq}`, file, url: PREVIEW.test(file.name) ? URL.createObjectURL(file) : null });
    }
    fresh.sort((a, b) => a.file.name.localeCompare(b.file.name, 'ko', { numeric: true }));
    set((s) => ({ files: [...s.files, ...fresh], skipped: s.skipped + skipped }));
    return fresh.length;
  },
  remove: (id) =>
    set((s) => {
      const f = s.files.find((x) => x.id === id);
      if (f?.url) URL.revokeObjectURL(f.url);
      return { files: s.files.filter((x) => x.id !== id) };
    }),
  clear: () =>
    set((s) => {
      for (const f of s.files) if (f.url) URL.revokeObjectURL(f.url);
      return { files: [], skipped: 0 };
    }),
}));
