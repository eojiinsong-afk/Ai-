import sharp from 'sharp';
import type { Domain } from '../vocab/vocabulary';
import { AnalysisError } from './errors';

/**
 * 분석용 사진 만들기: 이미 똑바로 세운 저장본을 긴 변 maxPx 이하 JPEG(0.78, 약 100KB)로 줄여 base64 로.
 * 원본급 저장본(2560px)은 A4 PDF 출력용으로 그대로 두고, AI 에는 이 가벼운 복사본만 보낸다.
 * 전시 책은 글자를 읽어야 하므로 더 크게(기본 1280px) 보낸다.
 */
export async function prepareAnalysisImage(image: Buffer, maxPx: number): Promise<{ base64: string; width: number; height: number; bytes: number }> {
  try {
    const { data, info } = await sharp(image)
      .resize({ width: maxPx, height: maxPx, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 78, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
    return { base64: data.toString('base64'), width: info.width, height: info.height, bytes: data.length };
  } catch (err) {
    throw new AnalysisError('image_error', `분석용 사진을 만들 수 없습니다 (${(err as Error).message})`);
  }
}

export function analyzeMaxPxFor(domain: Domain, sizes: { analyzeMaxPx: number; analyzeMaxPxText: number }): number {
  return domain === '전시' ? sizes.analyzeMaxPxText : sizes.analyzeMaxPx;
}
