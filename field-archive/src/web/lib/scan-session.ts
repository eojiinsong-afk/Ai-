/**
 * 스캔(분석) 한 차례를 세는 순수 계산 — 화면·소리와 떨어져 있어 시험하기 쉽다.
 * 첫 'started' 에서 차례가 열리고, 'idle'(대기열이 비었음) 에서 닫히며 완료 요약을 돌려준다.
 * 'paused'·'stopped' 로 끝나면 완료가 아니라서 알림을 내지 않는다.
 */
export interface ScanSession {
  startedAt: number;
  done: number;
  failed: number;
  /** 가장 많이 남았던 수 + 끝낸 수 = 이번 차례의 전체 장수 (중간에 사진이 더 들어오면 늘어난다) */
  total: number;
  lastPhotoId: string | null;
}

export interface ScanSummary {
  done: number;
  failed: number;
  total: number;
  ms: number;
}

export type ScanEvent =
  | { type: 'started'; photoId: string; /** 이 사진 포함 남은 수 */ remaining: number }
  | { type: 'done' }
  | { type: 'failed' }
  | { type: 'idle' }
  | { type: 'paused' }
  | { type: 'stopped' };

export function stepSession(s: ScanSession | null, e: ScanEvent, now: number): { session: ScanSession | null; finished: ScanSummary | null } {
  switch (e.type) {
    case 'started': {
      const base = s ?? { startedAt: now, done: 0, failed: 0, total: 0, lastPhotoId: null };
      // remaining = 지금 스캔하는 사진을 포함해 남은 수 (서버 기준)
      const total = Math.max(base.total, base.done + base.failed + Math.max(1, e.remaining));
      return { session: { ...base, total, lastPhotoId: e.photoId }, finished: null };
    }
    case 'done':
      return { session: s ? { ...s, done: s.done + 1 } : s, finished: null };
    case 'failed':
      return { session: s ? { ...s, failed: s.failed + 1 } : s, finished: null };
    case 'idle': {
      if (!s || s.done + s.failed === 0) return { session: null, finished: null };
      return { session: null, finished: { done: s.done, failed: s.failed, total: Math.max(s.total, s.done + s.failed), ms: Math.max(0, now - s.startedAt) } };
    }
    case 'paused':
    case 'stopped':
      return { session: null, finished: null };
  }
}

/** 완료 알림 문장 */
export function summaryText(f: ScanSummary): { title: string; sub: string } {
  const sec = Math.round(f.ms / 1000);
  const time = sec >= 60 ? `${Math.floor(sec / 60)}분 ${sec % 60}초` : `${sec}초`;
  return {
    title: f.failed ? `SCAN COMPLETE · ${f.done}/${f.total} · ${f.failed} FAILED` : `SCAN COMPLETE · ${f.done}/${f.total}`,
    sub: f.failed ? `사진 ${f.done}장 분석을 마쳤습니다 (${time}). ${f.failed}장은 실패 — 다시 분석해 보세요.` : `사진 ${f.done}장 분석을 모두 마쳤습니다 (${time}).`,
  };
}

/** 사진마다 같은 자리에 뜨는 초점 상자들 (0~1 비율). 실제 물체 위치가 아니라 시각 효과용 */
export interface FocusBox {
  x: number;
  y: number;
  w: number;
  h: number;
  delay: number;
}
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
export function focusBoxes(seed: string, n = 4): FocusBox[] {
  let h = hash(seed) || 1;
  const rnd = () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return ((h >>> 0) % 10000) / 10000;
  };
  // 상자마다 사진의 다른 구역(2×2 칸을 돌아가며)에 놓아 한쪽에 몰리지 않게
  const start = Math.floor(rnd() * 4);
  return Array.from({ length: n }, (_, i) => {
    const cell = (start + i) % 4;
    const cx = (cell % 2) * 0.5;
    const cy = Math.floor(cell / 2) * 0.5;
    const w = 0.18 + rnd() * 0.2;
    const hh = 0.18 + rnd() * 0.2;
    const x = Math.min(0.98 - w, cx + 0.03 + rnd() * Math.max(0, 0.44 - w));
    const y = Math.min(0.97 - hh, cy + 0.06 + rnd() * Math.max(0, 0.4 - hh));
    return { x, y, w, h: hh, delay: i * 0.55 };
  });
}

/** 분석 중에 상자 이름표로 돌아가며 보이는 말 (AI 가 실제로 보는 항목) */
export const SCAN_STEPS = ['EDGE', 'SURFACE', 'LIGHT', 'MATERIAL', 'TEXT/OCR', 'SPACE', 'OBJECT', 'COLOR'] as const;
