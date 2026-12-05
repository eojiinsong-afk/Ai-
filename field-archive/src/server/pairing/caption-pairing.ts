/**
 * 작품-캡션 짝짓기 규칙 (데이터베이스 없이 사진 목록만 받아 계산).
 *
 *  - 캡션 사진: '작품캡션' 태그가 붙은 사진
 *  - 작품 사진: 같은 책에서 캡션이 아닌 사진
 *  - 촬영 시각 차이가 정해진 시간(기본 2분) 이내인 캡션 중 가장 가까운 것과 짝짓는다.
 *    거리가 같으면 뒤에 찍은 캡션 (작품을 먼저 찍고 캡션을 찍는 습관 기준)
 *  - 캡션 하나에 작품 여러 장이 짝지어질 수 있다 (같은 모형을 여러 각도로 찍는 경우)
 *  - 촬영 시각이 없는 사진은 짝짓지 않는다
 *  - 손으로 지정한 짝은 계산하지 않는다 (그대로 둠)
 */

export const CAPTION_TAG = '작품캡션';

export interface PairingInput {
  id: string;
  /** 현지 촬영 시각 'YYYY-MM-DDTHH:mm:ss' */
  capturedAt: string | null;
  tags: string[];
  pairingManual: boolean;
}

/** 촬영 시각 → 초 (현지 시각끼리 빼기만 하므로 시간대는 상관없음) */
export function capturedSeconds(capturedAt: string | null): number | null {
  if (!capturedAt) return null;
  const ms = Date.parse(`${capturedAt.slice(0, 19)}Z`);
  return Number.isFinite(ms) ? ms / 1000 : null;
}

export const isCaption = (p: Pick<PairingInput, 'tags'>) => p.tags.includes(CAPTION_TAG);

/**
 * 자동으로 정할 짝을 계산한다.
 * @returns 사진 id → 캡션 사진 id (짝 없음 = null). 손으로 지정한 사진은 결과에 없다.
 */
export function computeCaptionPairs(photos: PairingInput[], windowSec: number): Map<string, string | null> {
  const captions = photos
    .filter(isCaption)
    .map((p) => ({ id: p.id, t: capturedSeconds(p.capturedAt) }))
    .filter((c): c is { id: string; t: number } => c.t !== null);
  const out = new Map<string, string | null>();
  for (const p of photos) {
    if (p.pairingManual) continue;
    if (isCaption(p)) {
      out.set(p.id, null); // 캡션 사진 자신은 짝을 갖지 않는다
      continue;
    }
    const t = capturedSeconds(p.capturedAt);
    if (t === null) {
      out.set(p.id, null);
      continue;
    }
    let best: { id: string; d: number; t: number } | null = null;
    for (const c of captions) {
      const d = Math.abs(c.t - t);
      if (d > windowSec) continue;
      // 더 가깝거나, 거리가 같으면 뒤에 찍은 캡션
      if (!best || d < best.d || (d === best.d && c.t >= best.t)) best = { id: c.id, d, t: c.t };
    }
    out.set(p.id, best?.id ?? null);
  }
  return out;
}
