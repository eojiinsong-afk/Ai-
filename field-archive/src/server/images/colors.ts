/**
 * 대표 색 3개 — AI 없이 사진을 작게 줄여 색을 세 무리로 나눈다 (k-평균).
 * 무작위를 쓰지 않으므로 같은 사진은 항상 같은 결과가 나온다.
 */
import sharp from 'sharp';

export interface DominantColor {
  /** "#rrggbb" */
  hex: string;
  /** 사진에서 차지하는 비율 0~1 (소수 셋째 자리) */
  ratio: number;
}

type RGB = [number, number, number];

const SAMPLE_PX = 64;
const MAX_ITER = 30;
/** 이보다 가까운 두 색은 같은 색으로 합친다 (RGB 거리) */
const MERGE_DISTANCE = 18;

const dist2 = (a: RGB, b: RGB) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
const luminance = (c: RGB) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
const toHex = (c: RGB) => `#${c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;

/** RGB 픽셀 목록에서 대표 색을 고른다 (최대 k개, 비율 높은 순) */
export function kMeansColors(pixels: RGB[], k = 3): DominantColor[] {
  if (pixels.length === 0) return [];

  // 시작점: 밝기 순으로 줄 세운 뒤 1/6, 3/6, 5/6 지점의 색 (같은 색이면 건너뜀)
  const sorted = [...pixels].sort((a, b) => luminance(a) - luminance(b));
  const centers: RGB[] = [];
  for (let i = 0; i < k; i++) {
    const c = sorted[Math.min(sorted.length - 1, Math.floor(((2 * i + 1) / (2 * k)) * sorted.length))]!;
    if (!centers.some((x) => dist2(x, c) < 1)) centers.push([...c]);
  }

  const assign = new Int32Array(pixels.length).fill(-1);
  for (let iter = 0; iter < MAX_ITER; iter++) {
    let changed = false;
    for (let p = 0; p < pixels.length; p++) {
      let best = 0;
      let bestD = Infinity;
      for (let c = 0; c < centers.length; c++) {
        const d = dist2(pixels[p]!, centers[c]!);
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      if (assign[p] !== best) {
        assign[p] = best;
        changed = true;
      }
    }
    const sums = centers.map(() => [0, 0, 0, 0]);
    for (let p = 0; p < pixels.length; p++) {
      const s = sums[assign[p]!]!;
      const px = pixels[p]!;
      s[0]! += px[0];
      s[1]! += px[1];
      s[2]! += px[2];
      s[3]! += 1;
    }
    sums.forEach((s, c) => {
      if (s[3]! > 0) centers[c] = [s[0]! / s[3]!, s[1]! / s[3]!, s[2]! / s[3]!];
    });
    if (!changed) break;
  }

  let groups = centers.map((color, c) => ({
    color,
    count: assign.reduce((n, a) => (a === c ? n + 1 : n), 0),
  }));
  groups = groups.filter((g) => g.count > 0).sort((a, b) => b.count - a.count);

  // 거의 같은 색은 합친다
  const merged: typeof groups = [];
  for (const g of groups) {
    const near = merged.find((m) => dist2(m.color, g.color) < MERGE_DISTANCE ** 2);
    if (near) {
      const n = near.count + g.count;
      near.color = near.color.map((v, i) => (v * near.count + g.color[i]! * g.count) / n) as RGB;
      near.count = n;
    } else merged.push({ ...g });
  }

  return merged
    .sort((a, b) => b.count - a.count)
    .map((g) => ({ hex: toHex(g.color), ratio: Math.round((g.count / pixels.length) * 1000) / 1000 }));
}

/** 이미지(파일 내용)에서 대표 색 3개를 뽑는다. 투명한 부분은 흰 바탕으로 본다. */
export async function extractDominantColors(image: Buffer): Promise<DominantColor[]> {
  const { data, info } = await sharp(image)
    .resize(SAMPLE_PX, SAMPLE_PX, { fit: 'inside' })
    .flatten({ background: '#ffffff' })
    .removeAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true });
  const pixels: RGB[] = [];
  for (let i = 0; i + 2 < data.length; i += info.channels) pixels.push([data[i]!, data[i + 1]!, data[i + 2]!]);
  return kMeansColors(pixels, 3);
}
