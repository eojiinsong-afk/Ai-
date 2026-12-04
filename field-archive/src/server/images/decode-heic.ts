/**
 * HEIC 풀기.
 *  1순위: 맥에 원래 들어 있는 `sips` 로 변환 (빠름)
 *  2순위: 예비 해독기 heic-decode (맥이 아니거나 sips 가 실패할 때)
 *
 * 회전 처리 주의: HEIC 는 파일 안에 '회전 상자(irot)'와 EXIF 회전 정보를 함께 담는 경우가 많다.
 * 둘 다 적용하면 사진이 두 번 돌아가므로, 해독기가 내놓은 결과 기준으로 딱 한 번만 바로 세운다.
 *  - heic-decode: 회전 상자를 이미 적용해 똑바로 선 픽셀을 준다 → 추가 회전 없음
 *  - sips: 변환 결과 파일에 남은 회전 정보만 따른다 (원본 EXIF 는 보지 않음)
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import decode from 'heic-decode';
import sharp, { type Sharp } from 'sharp';

export type HeicDecoderSetting = 'auto' | 'sips' | 'libheif';

export interface HeicDecodeResult {
  /** 똑바로 선 상태의 이미지 (sharp 작업 시작점) */
  image: Sharp;
  method: 'sips' | 'libheif';
  /** 해독 전 원본 크기를 알 수 있으면 (libheif 만) */
  width: number | null;
  height: number | null;
  /** sips 가 실패해 예비 해독기로 넘어갔다면 그 이유 */
  fallbackReason: string | null;
}

export interface HeicDecodeOptions {
  setting: HeicDecoderSetting;
  /** 임시 파일을 둘 폴더 (data/tmp) */
  tmpDir: string;
  /** sips 단계에서 미리 줄일 긴 변 (변환 시간 단축). 0 이면 줄이지 않음 */
  maxPx: number;
  platform?: NodeJS.Platform;
  /** 시험용 교체 지점 */
  runSips?: (args: string[]) => Promise<void>;
}

const SIPS_TIMEOUT_MS = 30_000;

function defaultRunSips(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile('sips', args, { timeout: SIPS_TIMEOUT_MS }, (err, _stdout, stderr) => {
      if (err) reject(new Error(`sips 변환 실패: ${(stderr || err.message).trim().slice(0, 300)}`));
      else resolve();
    });
  });
}

export function shouldUseSips(setting: HeicDecoderSetting, platform: NodeJS.Platform = process.platform): boolean {
  return setting === 'sips' || (setting === 'auto' && platform === 'darwin');
}

async function decodeWithSips(bytes: Buffer, opts: HeicDecodeOptions): Promise<Sharp> {
  const id = randomUUID();
  const input = path.join(opts.tmpDir, `heic-${id}.heic`);
  const output = path.join(opts.tmpDir, `heic-${id}.tiff`);
  await fs.mkdir(opts.tmpDir, { recursive: true });
  try {
    await fs.writeFile(input, bytes);
    const args = ['-s', 'format', 'tiff'];
    if (opts.maxPx > 0) args.push('-Z', String(opts.maxPx));
    args.push(input, '--out', output);
    await (opts.runSips ?? defaultRunSips)(args);
    const converted = await fs.readFile(output);
    // 변환 결과에 남은 회전 정보만 적용
    return sharp(converted).autoOrient();
  } finally {
    await Promise.allSettled([fs.rm(input, { force: true }), fs.rm(output, { force: true })]);
  }
}

async function decodeWithLibheif(bytes: Buffer): Promise<{ image: Sharp; width: number; height: number }> {
  const { width, height, data } = await decode({ buffer: bytes });
  const u8 = data instanceof ArrayBuffer ? new Uint8Array(data) : data;
  const pixels = Buffer.from(u8.buffer, u8.byteOffset, width * height * 4);
  return { image: sharp(pixels, { raw: { width, height, channels: 4 } }), width, height };
}

export async function decodeHeic(bytes: Buffer, opts: HeicDecodeOptions): Promise<HeicDecodeResult> {
  let fallbackReason: string | null = null;
  if (shouldUseSips(opts.setting, opts.platform)) {
    try {
      const image = await decodeWithSips(bytes, opts);
      return { image, method: 'sips', width: null, height: null, fallbackReason: null };
    } catch (err) {
      fallbackReason = (err as Error).message;
    }
  }
  try {
    const r = await decodeWithLibheif(bytes);
    return { ...r, method: 'libheif', fallbackReason };
  } catch (err) {
    const why = fallbackReason ? ` (sips: ${fallbackReason})` : '';
    throw new Error(`HEIC 사진을 열 수 없습니다: ${(err as Error).message}${why}`);
  }
}
