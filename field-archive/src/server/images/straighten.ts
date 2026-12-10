/**
 * 18단계 자동 수직·수평 보정.
 * 사진에서 센 모서리(기둥·벽·문설주·처마선)의 기울기를 재서, 가장 많이 몰린 기울기만큼 -8°~+8° 안에서 반대로 돌리고
 * 돌려서 생긴 빈 모서리는 같은 비율의 가장 큰 사각형으로 잘라 낸다. 확신이 없으면(자연물·사선 위주) 건드리지 않는다.
 */
import sharp from 'sharp';

export const MAX_TILT = 8;
const BIN = 0.5;
const SPAN = 9; // 기울기 히스토그램 범위 ±9°
const NBINS = Math.round((SPAN * 2) / BIN);

export interface Tilt {
  /** 돌려야 할 각도 (시계 방향 +). 보정할 게 없으면 0 */
  deg: number;
  /** 0~1, 가장 많이 몰린 기울기가 가까운 축 모서리 중 얼마나 차지하는가 */
  confidence: number;
}

/** 가장 우세한 기울기 찾기 (순수 계산: 회색 화소 → 각도) */
export function tiltFromGray(gray: Uint8Array, w: number, h: number): Tilt {
  const hist = new Float64Array(NBINS);
  let strong = 0;
  let axisMass = 0;
  let allMass = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = gray[i - w + 1]! + 2 * gray[i + 1]! + gray[i + w + 1]! - gray[i - w - 1]! - 2 * gray[i - 1]! - gray[i + w - 1]!;
      const gy = gray[i + w - 1]! + 2 * gray[i + w]! + gray[i + w + 1]! - gray[i - w - 1]! - 2 * gray[i - w]! - gray[i - w + 1]!;
      const mag = Math.hypot(gx, gy);
      if (mag < 90) continue;
      strong++;
      allMass += mag;
      // 모서리 선의 방향 = 기울기 방향 + 90°, 가장 가까운 축(세로·가로)과의 차이 (-45°, 45°]
      let dev = (((Math.atan2(gy, gx) * 180) / Math.PI + 90) % 90 + 90) % 90;
      if (dev > 45) dev -= 90;
      if (Math.abs(dev) >= SPAN) continue;
      axisMass += mag;
      hist[Math.min(NBINS - 1, Math.floor((dev + SPAN) / BIN))]! += mag;
    }
  }
  if (strong < 500 || allMass === 0) return { deg: 0, confidence: 0 };
  // 이웃 3칸 합으로 매끈하게 → 봉우리
  let peak = 0;
  let best = -1;
  for (let b = 0; b < NBINS; b++) {
    const v = (hist[b - 1] ?? 0) + hist[b]! + (hist[b + 1] ?? 0);
    if (v > best) {
      best = v;
      peak = b;
    }
  }
  // 봉우리 둘레 ±1.5° 의 평균 기울기
  let m = 0;
  let wsum = 0;
  for (let b = Math.max(0, peak - 3); b <= Math.min(NBINS - 1, peak + 3); b++) {
    m += hist[b]! * (-SPAN + (b + 0.5) * BIN);
    wsum += hist[b]!;
  }
  if (!wsum || !axisMass) return { deg: 0, confidence: 0 };
  const dev = m / wsum;
  const confidence = wsum / axisMass;
  const axisShare = axisMass / allMass;
  // 사선·자연물 위주(축에 붙은 모서리가 적거나, 몰림이 약함)면 그냥 둔다
  if (confidence < 0.38 || axisShare < 0.28) return { deg: 0, confidence };
  const deg = Math.max(-MAX_TILT, Math.min(MAX_TILT, -dev));
  return { deg: Math.abs(deg) < 0.3 ? 0 : Math.round(deg * 10) / 10, confidence };
}

export async function detectTilt(image: Buffer): Promise<Tilt> {
  const { data, info } = await sharp(image).resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true }).greyscale().blur(0.8).raw().toBuffer({ resolveWithObject: true });
  return tiltFromGray(data, info.width, info.height);
}

export interface StraightenOptions {
  thumbPx: number;
  webpQuality: number;
}
export interface Straightened {
  stored: { data: Buffer; width: number; height: number };
  thumbnail: { data: Buffer; width: number; height: number };
}

/** 같은 비율의 가장 큰 사각형이 도는 사진 안에 들어가는 배율 */
export const insetScale = (w: number, h: number, deg: number) => {
  const t = (Math.abs(deg) * Math.PI) / 180;
  return Math.min(w / (w * Math.cos(t) + h * Math.sin(t)), h / (w * Math.sin(t) + h * Math.cos(t)));
};

/** deg 만큼 돌리고(시계 방향 +) 빈 모서리를 잘라 낸 저장본 + 썸네일. deg 가 0 이면 그대로 */
export async function straightenImage(upright: Buffer, deg: number, o: StraightenOptions): Promise<Straightened> {
  let pipeline = sharp(upright);
  const meta = await pipeline.metadata();
  const w = meta.width ?? 0;
  const h = meta.height ?? 0;
  const angle = Math.max(-MAX_TILT, Math.min(MAX_TILT, deg));
  if (angle !== 0 && w > 0 && h > 0) {
    const rot = await sharp(upright).rotate(angle, { background: '#ffffff' }).raw().toBuffer({ resolveWithObject: true });
    const s = insetScale(w, h, angle) * 0.995;
    const cw = Math.max(1, Math.floor(w * s));
    const ch = Math.max(1, Math.floor(h * s));
    pipeline = sharp(rot.data, { raw: { width: rot.info.width, height: rot.info.height, channels: rot.info.channels } }).extract({
      left: Math.max(0, Math.floor((rot.info.width - cw) / 2)),
      top: Math.max(0, Math.floor((rot.info.height - ch) / 2)),
      width: Math.min(cw, rot.info.width),
      height: Math.min(ch, rot.info.height),
    });
  }
  const stored = await pipeline.webp({ quality: o.webpQuality, effort: 4 }).toBuffer({ resolveWithObject: true });
  const thumb = await sharp(stored.data)
    .resize({ width: o.thumbPx, height: o.thumbPx, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: Math.min(o.webpQuality, 78), effort: 4 })
    .toBuffer({ resolveWithObject: true });
  return {
    stored: { data: stored.data, width: stored.info.width, height: stored.info.height },
    thumbnail: { data: thumb.data, width: thumb.info.width, height: thumb.info.height },
  };
}
