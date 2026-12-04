/**
 * 바로 세운 사진을 저장본(WebP)과 썸네일로 만든다.
 *  - 긴 변 기준으로 줄이며, 작은 사진은 키우지 않는다.
 *  - 결과 파일에는 위치·기종 등 사진 정보를 넣지 않는다 (정보는 데이터베이스에만 보관).
 */
import sharp, { type Sharp } from 'sharp';

export interface RenderOptions {
  storeMaxPx: number;
  thumbPx: number;
  webpQuality: number;
}

export interface RenderedImage {
  data: Buffer;
  width: number;
  height: number;
}

export interface RenderedOutputs {
  stored: RenderedImage;
  thumbnail: RenderedImage;
}

const fitInside = (px: number) => ({ width: px, height: px, fit: 'inside' as const, withoutEnlargement: true });

export async function renderOutputs(upright: Sharp, opts: RenderOptions): Promise<RenderedOutputs> {
  const stored = await upright
    .resize(fitInside(opts.storeMaxPx))
    .webp({ quality: opts.webpQuality, effort: 4 })
    .toBuffer({ resolveWithObject: true });
  const thumb = await sharp(stored.data)
    .resize(fitInside(opts.thumbPx))
    .webp({ quality: Math.min(opts.webpQuality, 78), effort: 4 })
    .toBuffer({ resolveWithObject: true });
  return {
    stored: { data: stored.data, width: stored.info.width, height: stored.info.height },
    thumbnail: { data: thumb.data, width: thumb.info.width, height: thumb.info.height },
  };
}
