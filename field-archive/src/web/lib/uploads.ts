/**
 * 사진 올리기 관리
 *  - 한 번에 3장씩 동시에 올린다 (AI 분석은 서버에서 한 장씩)
 *  - 올리기 전에 바로 카드를 보여 준다: JPG·PNG 는 미리보기, HEIC 는 파일 이름과 촬영 날짜
 *    (HEIC 는 브라우저가 못 보여 주므로 서버가 변환을 끝내면 썸네일이 채워진다)
 */
import exifr from 'exifr';
import { create } from 'zustand';
import { api, type IngestResult, type Photo } from './api';

export const UPLOAD_CONCURRENCY = 3;

export type UploadStatus = 'waiting' | 'uploading' | 'added' | 'duplicate' | 'skipped' | 'error';

export interface UploadItem {
  id: string;
  bookId: string;
  name: string;
  size: number;
  status: UploadStatus;
  /** 브라우저가 바로 보여 줄 수 있는 사진의 미리보기 주소 */
  previewUrl: string | null;
  /** 사진 속 촬영 시각 (읽을 수 있으면) */
  capturedAt: Date | null;
  message: string | null;
  photo: Photo | null;
}

const PREVIEWABLE = /\.(jpe?g|png|webp|gif|avif)$/i;

interface UploadState {
  items: UploadItem[];
  patch: (id: string, p: Partial<UploadItem>) => void;
  clearFinished: (bookId: string) => void;
}

export const useUploads = create<UploadState>((set) => ({
  items: [],
  patch: (id, p) => set((s) => ({ items: s.items.map((i) => (i.id === id ? { ...i, ...p } : i)) })),
  clearFinished: (bookId) =>
    set((s) => ({ items: s.items.filter((i) => i.bookId !== bookId || i.status === 'waiting' || i.status === 'uploading') })),
}));

let seq = 0;
const files = new Map<string, File>();
let running = 0;
const listeners = new Set<(item: UploadItem, result: IngestResult | null) => void>();

/** 한 장 올리기가 끝날 때마다 알림 받기 */
export function onUploaded(fn: (item: UploadItem, result: IngestResult | null) => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** 사진 속 촬영 시각 읽기 (실패하면 null) */
export async function readCapturedAt(file: Blob): Promise<Date | null> {
  try {
    const r = (await exifr.parse(file, { pick: ['DateTimeOriginal', 'CreateDate'] })) as { DateTimeOriginal?: Date; CreateDate?: Date } | undefined;
    const d = r?.DateTimeOriginal ?? r?.CreateDate;
    return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
  } catch {
    return null;
  }
}

/** 여러 사진 중 가장 이른 촬영 시각 (책 이름 제안용, 앞쪽 몇 장만 본다) */
export async function earliestCapture(list: File[], sample = 12): Promise<Date | null> {
  const dates = await Promise.all(list.slice(0, sample).map(readCapturedAt));
  const valid = dates.filter((d): d is Date => d !== null);
  return valid.length ? new Date(Math.min(...valid.map((d) => d.getTime()))) : null;
}

/** 책에 사진들 올리기 시작 */
export function enqueueUploads(bookId: string, list: File[]): void {
  const fresh: UploadItem[] = list.map((f) => {
    const id = `u${++seq}`;
    files.set(id, f);
    return {
      id,
      bookId,
      name: f.name,
      size: f.size,
      status: 'waiting',
      previewUrl: PREVIEWABLE.test(f.name) ? URL.createObjectURL(f) : null,
      capturedAt: null,
      message: null,
      photo: null,
    };
  });
  useUploads.setState((s) => ({ items: [...s.items, ...fresh] }));
  // 촬영 날짜는 천천히 채운다 (카드가 먼저 보이게)
  void (async () => {
    for (const item of fresh) {
      const f = files.get(item.id);
      if (!f) continue;
      const d = await readCapturedAt(f);
      if (d) useUploads.getState().patch(item.id, { capturedAt: d });
    }
  })();
  pump();
}

function pump() {
  while (running < UPLOAD_CONCURRENCY) {
    const next = useUploads.getState().items.find((i) => i.status === 'waiting');
    if (!next) return;
    running++;
    useUploads.getState().patch(next.id, { status: 'uploading' });
    void uploadOne(next).finally(() => {
      running--;
      pump();
    });
  }
}

async function uploadOne(item: UploadItem) {
  const file = files.get(item.id);
  const { patch } = useUploads.getState();
  let result: IngestResult | null = null;
  try {
    if (!file) throw new Error('파일을 찾을 수 없습니다');
    result = await api.upload(item.bookId, file);
    if (result.status === 'added') patch(item.id, { status: 'added', photo: result.photo });
    else if (result.status === 'duplicate') patch(item.id, { status: 'duplicate', message: result.message });
    else patch(item.id, { status: 'skipped', message: result.reason });
  } catch (err) {
    patch(item.id, { status: 'error', message: (err as Error).message });
  } finally {
    files.delete(item.id);
  }
  const done = useUploads.getState().items.find((i) => i.id === item.id)!;
  for (const l of listeners) l(done, result);
}

export function releasePreview(item: UploadItem) {
  if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
}
