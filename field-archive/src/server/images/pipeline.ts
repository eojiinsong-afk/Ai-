/**
 * 사진 한 장 처리: 종류 확인 → 지문 → (중복이면 여기서 끝) → 정보 읽기 → 풀기·바로 세우기
 *                → 저장본·썸네일 → 대표 색.
 * 데이터베이스 저장은 하지 않는다 (다음 단계에서 연결).
 */
import { performance } from 'node:perf_hooks';
import sharp, { type Sharp } from 'sharp';
import { type DominantColor, extractDominantColors } from './colors';
import { type DetectResult, detectImage, type ImageKind } from './detect';
import { decodeHeic, type HeicDecoderSetting } from './decode-heic';
import { type PhotoMetadata, readPhotoMetadata } from './exif';
import { GPS_NOTE_TEXT } from './gps-note';
import { fingerprint as makeFingerprint } from './fingerprint';
import { type RenderedImage, renderOutputs } from './normalize';
import { detectTilt, straightenImage } from './straighten';

export interface PhotoWarning {
  code: 'no_captured_at' | 'no_gps' | 'heic_fallback';
  message: string;
}

export interface StoredMetadata extends PhotoMetadata {
  sourceKind: ImageKind;
  /** 원본 사진의 크기 (바로 세운 기준, 알 수 없으면 null) */
  originalWidth: number | null;
  originalHeight: number | null;
  decoder: 'sharp' | 'sips' | 'libheif';
}

export interface ProcessedPhoto {
  status: 'processed';
  fingerprint: string;
  /** 저장본 형식 */
  mime: 'image/webp';
  sourceMime: string;
  originalBytes: number;
  outputBytes: number;
  /** 저장본 크기 */
  width: number;
  height: number;
  image: Buffer;
  thumbnail: RenderedImage;
  /** 18단계: 돌리기 전(바로 세운) 저장본 — 자동 보정을 했을 때만. 원본 복원·각도 미세조정에 쓴다 */
  original?: Buffer;
  /** 적용한 보정 각도 (시계 방향 +) */
  straightenDeg: number;
  metadata: StoredMetadata;
  warnings: PhotoWarning[];
  dominantColors: DominantColor[];
  /** 단계별 소요 시간(ms) */
  timings: { metadata: number; decode: number; render: number; colors: number; total: number };
}

export interface DuplicatePhoto {
  status: 'duplicate';
  fingerprint: string;
}

export type ProcessResult = ProcessedPhoto | DuplicatePhoto;

export interface ProcessOptions {
  storeMaxPx: number;
  thumbPx: number;
  webpQuality: number;
  heicDecoder: HeicDecoderSetting;
  /** 임시 파일 폴더 (data/tmp) */
  tmpDir: string;
  /** 이미 올린 사진인지 확인 (지문으로). true 면 무거운 처리 없이 바로 끝낸다 */
  isDuplicate?: (fingerprint: string) => boolean | Promise<boolean>;
  platform?: NodeJS.Platform;
  /** 시험용 교체 지점 */
  runSips?: (args: string[]) => Promise<void>;
}

export class UnsupportedFileError extends Error {
  constructor(
    public readonly filename: string,
    public readonly detection: Extract<DetectResult, { supported: false }>,
  ) {
    super(`${filename}: ${detection.reason}`);
    this.name = 'UnsupportedFileError';
  }
}

export async function processPhoto(bytes: Buffer, filename: string, opts: ProcessOptions): Promise<ProcessResult> {
  const t0 = performance.now();
  const detection = detectImage(bytes, filename);
  if (!detection.supported) throw new UnsupportedFileError(filename, detection);

  const fp = makeFingerprint(bytes);
  if (opts.isDuplicate && (await opts.isDuplicate(fp))) return { status: 'duplicate', fingerprint: fp };

  const warnings: PhotoWarning[] = [];

  const tMeta = performance.now();
  const meta = await readPhotoMetadata(bytes, detection.kind);
  const metaMs = performance.now() - tMeta;

  const tDecode = performance.now();
  let upright: Sharp;
  let decoder: StoredMetadata['decoder'];
  let originalWidth: number | null = null;
  let originalHeight: number | null = null;
  if (detection.kind === 'heic') {
    const r = await decodeHeic(bytes, {
      setting: opts.heicDecoder,
      tmpDir: opts.tmpDir,
      maxPx: opts.storeMaxPx,
      platform: opts.platform,
      runSips: opts.runSips,
    });
    upright = r.image;
    decoder = r.method;
    originalWidth = r.width;
    originalHeight = r.height;
    if (r.fallbackReason) warnings.push({ code: 'heic_fallback', message: `HEIC 예비 해독기를 사용했습니다 (${r.fallbackReason})` });
  } else {
    upright = sharp(bytes, { failOn: 'error' }).autoOrient();
    decoder = 'sharp';
    const m = await sharp(bytes).metadata();
    if (m.width && m.height) {
      const swap = (m.orientation ?? 1) >= 5;
      originalWidth = swap ? m.height : m.width;
      originalHeight = swap ? m.width : m.height;
    }
  }
  const decodeMs = performance.now() - tDecode;

  const tRender = performance.now();
  const rendered = await renderOutputs(upright, opts);
  let { stored, thumbnail } = rendered;
  let original: Buffer | undefined;
  let straightenDeg = 0;
  try {
    const tilt = await detectTilt(stored.data);
    if (tilt.deg !== 0) {
      const fixed = await straightenImage(stored.data, tilt.deg, opts);
      original = stored.data;
      straightenDeg = tilt.deg;
      stored = fixed.stored;
      thumbnail = fixed.thumbnail;
    }
  } catch {
    /* 보정이 안 되면 그대로 저장 */
  }
  const renderMs = performance.now() - tRender;

  const tColors = performance.now();
  const dominantColors = await extractDominantColors(thumbnail.data);
  const colorsMs = performance.now() - tColors;

  if (!meta.capturedAt)
    warnings.push({ code: 'no_captured_at', message: '촬영 시각 정보가 없습니다 (책의 연월은 폴더 이름이나 다른 사진으로 정합니다)' });
  if (!meta.gps) warnings.push({ code: 'no_gps', message: `위치 정보가 없습니다 — ${meta.gpsNote !== 'ok' ? GPS_NOTE_TEXT[meta.gpsNote].long : ''}`.replace(/ — $/, '') });

  return {
    status: 'processed',
    fingerprint: fp,
    mime: 'image/webp',
    sourceMime: detection.mime,
    originalBytes: bytes.length,
    outputBytes: stored.data.length,
    width: stored.width,
    height: stored.height,
    image: stored.data,
    thumbnail,
    ...(original ? { original } : {}),
    straightenDeg,
    metadata: { ...meta, sourceKind: detection.kind, originalWidth, originalHeight, decoder },
    warnings,
    dominantColors,
    timings: {
      metadata: Math.round(metaMs),
      decode: Math.round(decodeMs),
      render: Math.round(renderMs),
      colors: Math.round(colorsMs),
      total: Math.round(performance.now() - t0),
    },
  };
}
