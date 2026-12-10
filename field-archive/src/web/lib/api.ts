/** 서버 창구 부르기 — 실패하면 서버가 준 한국어 오류 문장을 그대로 던진다 */
import type { ProviderStatus } from '../../server/ai/provider';
import type { Book, BookSummary } from '../../server/db/repo/books';
import type { AnalysisStatus, Photo } from '../../server/db/repo/photos';
import type { PlateHit, PlateSearchResult } from '../../server/db/repo/plate-search';
import type { SearchResult } from '../../server/db/repo/search';
import type { SnapshotInfo } from '../../server/demo/snapshot';
import type { Training } from '../../server/archivist/training';
import type { BookPlace } from '../../server/geo/places';
import type { AirdropState } from '../../server/routes/airdrop';
import type { LiveEvent } from '../../server/events/bus';
import type { IngestResult } from '../../server/ingest/ingest-photo';
import type { QueueState } from '../../server/queue/worker';
import type { Domain } from '../../server/vocab/vocabulary';

export type { AirdropState, PlateHit, PlateSearchResult, Book, BookPlace, BookSummary, Domain, IngestResult, LiveEvent, Photo, SearchResult, SnapshotInfo, Training };

/** GET /api/config — 카카오 키 + 분석 엔진 */
export interface AppConfigInfo {
  kakaoJsKey: string;
  aiProvider: 'gemini';
  aiModel: string;
  aiReady: boolean;
  aiMessage: string;
  engineLabel: string;
  geminiKeySet: boolean;
  kakaoKeySet: boolean;
}

/** GET /api/settings/keys — 키는 가린 모양만 온다 */
export interface KeysInfo {
  gemini: { set: boolean; masked: string; model: string };
  kakao: { set: boolean; masked: string };
  envFile: string;
  shellOverrides: Array<'GEMINI_API_KEY' | 'VITE_KAKAO_JS_KEY'>;
  kakaoOrigins: string[];
}
export interface KeysSaved extends KeysInfo {
  saved?: { file: string; created: boolean; keys: string[] };
  gemini_check: { ok: boolean; message: string } | null;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('답사 서재 서버에 연결할 수 없습니다. 터미널에서 npm start 가 켜져 있는지 확인해 주세요.', 0);
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(data.error ?? `요청 실패 (${res.status})`, res.status);
  return data as T;
}

export interface AppState {
  ai: ProviderStatus;
  queue: { state: QueueState; pausedBecause: string | null; currentPhotoId: string | null };
  counts: Record<AnalysisStatus, number>;
}

export interface BookDetail {
  book: Book;
  photos: Photo[];
  counts: Record<AnalysisStatus, number>;
  editedCount: number;
  pairs: Array<{ artworkId: string; captionId: string; summary: string; manual: boolean }>;
}

export interface PhotoDetail {
  photo: Photo;
  book: Book | null;
  caption: { photo: Photo; summary: string } | null;
  artworks: Photo[];
}

export interface SearchParams {
  q: string;
  tags: string[];
  domain: Domain | null;
  bookId: string | null;
  limit?: number;
}

export const api = {
  state: () => call<AppState>('GET', '/api/state'),
  warmup: () => call<{ ms: number }>('POST', '/api/ai/warmup'),
  retryFailed: (bookId?: string) => call<{ queued: number }>('POST', '/api/ai/retry-failed', { bookId }),

  config: () => call<AppConfigInfo>('GET', '/api/config'),
  keys: () => call<KeysInfo>('GET', '/api/settings/keys'),
  saveKeys: (input: { GEMINI_API_KEY?: string; VITE_KAKAO_JS_KEY?: string }) => call<KeysSaved>('POST', '/api/settings/keys', input),
  checkKeys: () => call<KeysSaved>('POST', '/api/settings/keys/check'),
  demo: () => call<{ snapshot: SnapshotInfo | null; beforeReset: SnapshotInfo | null; busy: 'reset' | 'save' | null }>('GET', '/api/demo'),
  demoReset: (undo = false) => call<{ restored: SnapshotInfo; backup: SnapshotInfo; stoppedAnalysis: string | null }>('POST', '/api/demo/reset', { undo }),
  books: () => call<{ books: BookSummary[] }>('GET', '/api/books'),
  book: (id: string) => call<BookDetail>('GET', `/api/books/${id}`),
  createBook: (input: { folderName?: string; title?: string; visitYm?: string | null; category?: Domain }) =>
    call<{ book: Book; created: boolean }>('POST', '/api/books', input),
  updateBook: (id: string, patch: Partial<Pick<Book, 'title' | 'visitYm' | 'category' | 'description' | 'coverPhotoId' | 'locationAddress'>>) =>
    call<{ book: Book }>('PATCH', `/api/books/${id}`, patch),
  deleteBook: (id: string) => call<{ removed: number }>('DELETE', `/api/books/${id}`),
  reanalyzeBook: (id: string, opts: { includeEdited?: boolean; onlyFailed?: boolean }) =>
    call<{ queued: number; skippedEdited: number }>('POST', `/api/books/${id}/reanalyze`, opts),

  photo: (id: string) => call<PhotoDetail>('GET', `/api/photos/${id}`),
  updatePhoto: (id: string, patch: Partial<Pick<Photo, 'title' | 'description' | 'ocrText'>>) =>
    call<{ photo: Photo }>('PATCH', `/api/photos/${id}`, patch),
  addTag: (id: string, word: string) => call<{ photo: Photo }>('POST', `/api/photos/${id}/tags`, { word }),
  removeTag: (id: string, tag: string) => call<{ photo: Photo }>('DELETE', `/api/photos/${id}/tags/${encodeURIComponent(tag)}`),
  setCaption: (id: string, captionId: string | null) => call<{ photo: Photo }>('PUT', `/api/photos/${id}/caption`, { captionId }),
  autoCaption: (id: string) => call<{ photo: Photo }>('DELETE', `/api/photos/${id}/caption`),
  reanalyzePhoto: (id: string) => call<{ queued: boolean; photo: Photo }>('POST', `/api/photos/${id}/reanalyze`),
  deletePhoto: (id: string) => call<{ ok: true }>('DELETE', `/api/photos/${id}`),

  /** 17단계: 낱장 검색 */
  searchPlates: (q: string) => call<PlateSearchResult>('GET', `/api/plates/search?q=${encodeURIComponent(q)}`),
  search: (p: SearchParams) => {
    const qs = new URLSearchParams();
    if (p.q.trim()) qs.set('q', p.q.trim());
    if (p.tags.length) qs.set('tags', p.tags.join(','));
    if (p.domain) qs.set('domain', p.domain);
    if (p.bookId) qs.set('bookId', p.bookId);
    if (p.limit) qs.set('limit', String(p.limit));
    return call<SearchResult>('GET', `/api/search?${qs}`);
  },
  tags: (opts: { domain?: Domain | null; bookId?: string | null } = {}) => {
    const qs = new URLSearchParams();
    if (opts.domain) qs.set('domain', opts.domain);
    if (opts.bookId) qs.set('bookId', opts.bookId);
    return call<{ tags: Array<{ tag: string; kind: 'standard' | 'extra'; count: number }> }>('GET', `/api/tags?${qs}`);
  },
  vocab: () => call<{ domains: Record<Domain, Record<string, string[]>>; synonyms: Record<string, string[]> }>('GET', '/api/vocab'),
  addWord: (word: string, domain: Domain) =>
    call<{ result: { status: 'added' | 'exists'; tag: string }; promoted: number }>('POST', '/api/vocab', { word, domain }),

  /** 공유 PDF 만들기 (data/exports 에 저장) · A4 세로/가로 */
  makeExport: (input: { photoIds: string[]; title: string; keywords: string[]; perPage: 1 | 2 | 4; theme: 'light' | 'dark'; orientation: PdfOrientation }) =>
    call<{ file: string; url: string; bytes: number; pages: number; records: number; tracks: number; title: string; orientation: PdfOrientation; missing: string[] }>('POST', '/api/exports', input),
  /** 맥 Finder 에서 그 PDF 를 골라 보여 주기 */
  revealExport: (file: string) => call<{ ok: true }>('POST', `/api/exports/${encodeURIComponent(file)}/reveal`),

  // ── ARCHIVIST: 분류 색인 · 통합 분석 · 접수 ──
  catalog: () => call<CatalogInfo>('GET', '/api/catalog'),
  setMemo: (id: string, memo: string) => call<{ book: Book }>('PUT', `/api/books/${id}/memo`, { memo }),
  removeAudio: (id: string) => call<{ book: Book }>('DELETE', `/api/books/${id}/audio`),
  startDossier: (id: string) => call<{ started: boolean }>('POST', `/api/books/${id}/dossier`, {}),
  /** 17단계: 분류 직접 고르기 · 새 분류 만들기 (고른 분류는 다시 분석해도 그대로) */
  /** 18단계: 수직·수평 보정 — deg 직접 / auto 자동으로 찾은 각도 / restore 원본 */
  straighten: (id: string, body: { deg?: number; auto?: boolean; restore?: boolean }) => call<{ photo: Photo }>('PUT', `/api/photos/${id}/straighten`, body),
  setClass: (id: string, name: string) => call<{ book: Book; newClass: string | null }>('PUT', `/api/books/${id}/class`, { name }),
  editPlate: (id: string, patch: { caption?: string; details?: string[] }) => call<{ photo: Photo }>('PATCH', `/api/photos/${id}/plate`, patch),
  /** 맥북 마이크 녹음 붙이기 (문헌철당 하나, 다시 녹음하면 바뀐다). mime: audio/mp4(Safari) · audio/webm(Chrome) */
  uploadRecording: async (bookId: string, blob: Blob, mime: string): Promise<{ book: Book }> => {
    const form = new FormData();
    const ext = /mp4|m4a|aac/.test(mime) ? 'm4a' : /ogg/.test(mime) ? 'ogg' : /wav/.test(mime) ? 'wav' : 'webm';
    form.append('file', new File([blob], `recording.${ext}`, { type: mime.split(';')[0] }), `recording.${ext}`);
    let res: Response;
    try {
      res = await fetch(`/api/books/${bookId}/audio`, { method: 'POST', body: form });
    } catch {
      throw new ApiError('서버에 연결할 수 없어 음성을 올리지 못했습니다', 0);
    }
    const data = (await res.json().catch(() => ({}))) as { book: Book; error?: string };
    if (!res.ok) throw new ApiError(data.error ?? `음성 올리기 실패 (${res.status})`, res.status);
    return data;
  },

  // ── 12단계: 소재지 좌표 · AI 훈련 ──
  places: () => call<{ places: BookPlace[] }>('GET', '/api/places'),
  /** 15단계: [AirDrop 받기] */
  airdrop: () => call<AirdropState>('GET', '/api/airdrop'),
  setAirdrop: (on: boolean) => call<AirdropState>('POST', '/api/airdrop', { on }),
  setGeo: (id: string, body: { text: string } | { lat: number; lng: number } | { clear: true }) => call<{ book: Book; places: BookPlace[] }>('PUT', `/api/books/${id}/geo`, body),
  training: () => call<Training>('GET', '/api/training'),
  trainingPreview: (mode: 'photo' | 'dossier') => call<{ text: string }>('GET', `/api/training/preview?mode=${mode}`),
  addTrainingWord: (category: string, group: string, word: string) => call<Training>('POST', '/api/training/words', { category, group, word }),
  removeTrainingWord: (category: string, word: string) => call<Training>('DELETE', '/api/training/words', { category, word }),
  addBanned: (word: string) => call<Training>('POST', '/api/training/banned', { word }),
  removeBanned: (word: string) => call<Training>('DELETE', '/api/training/banned', { word }),
  setRules: (rules: string[]) => call<Training>('PUT', '/api/training/rules', { rules }),
  resetTraining: () => call<Training>('POST', '/api/training/reset', {}),
  setFewshot: (photoId: string, pinned: boolean) => call<Training>('POST', `/api/photos/${photoId}/fewshot`, { pinned }),

  /** 사진 한 장 올리기 */
  upload: async (bookId: string, file: File, signal?: AbortSignal): Promise<IngestResult> => {
    const form = new FormData();
    form.append('file', file, file.name);
    let res: Response;
    try {
      res = await fetch(`/api/books/${bookId}/photos`, { method: 'POST', body: form, signal });
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
      throw new ApiError('서버에 연결할 수 없어 올리지 못했습니다', 0);
    }
    const data = (await res.json().catch(() => ({}))) as IngestResult & { error?: string };
    if (!res.ok) throw new ApiError(data.error ?? `올리기 실패 (${res.status})`, res.status);
    return data;
  },
};

/** v 를 주면 그 버전의 파일만 새로 받는다 (사진을 다시 세웠을 때) */
export const fileUrl = (key: string, v?: string) => `/files/${key}${v ? `?v=${encodeURIComponent(v)}` : ''}`;

export interface CatalogClass {
  name: string;
  createdAt: string;
  count: number;
}
export interface CatalogInfo {
  classes: CatalogClass[];
  total: number;
  unclassified: number;
}
/** 기록대장 CSV 주소 (books/photos 를 주면 그 문헌철만) */
export const ledgerUrl = (o: { books?: string[]; photos?: string[] } = {}) => {
  const q = new URLSearchParams();
  if (o.books?.length) q.set('books', o.books.join(','));
  if (o.photos?.length) q.set('photos', o.photos.join(','));
  const qs = q.toString();
  return `/api/ledger.csv${qs ? `?${qs}` : ''}`;
};
export const MEMO_EXT = /\.(txt|md)$/i;

/** 출력 PDF 방향 — A4 세로(도판 위아래) · 가로(도판 좌우) */
export type PdfOrientation = 'portrait' | 'landscape';
