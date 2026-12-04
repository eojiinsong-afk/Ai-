/**
 * 사진 정보 읽기 — 촬영 시각, 위치, 회전 방향, 기종.
 * 정보가 없으면 빈칸(null)으로 두고, 오류로 멈추지 않는다.
 */
import exifr from 'exifr';

type ExifrOptions = Exclude<Parameters<typeof exifr.parse>[1], boolean | undefined | string[]>;
import type { ImageKind } from './detect';
import { extractHeifExif } from './heif-exif';

export interface GpsPoint {
  lat: number;
  lng: number;
  /** 해발 고도(m), 없으면 null */
  alt: number | null;
}

export interface PhotoMetadata {
  /** 촬영한 곳의 현지 시각 "YYYY-MM-DDTHH:mm:ss" (시간대 표시 없음) */
  capturedAt: string | null;
  /** 현지 시간대 "+09:00" (아이폰이 기록한 경우) */
  capturedOffset: string | null;
  gps: GpsPoint | null;
  /** 회전 방향 1~8 (1 = 그대로) */
  orientation: number;
  make: string | null;
  model: string | null;
  lensModel: string | null;
  /** 사진 정보 덩어리를 찾았는지 */
  exifFound: boolean;
}

const EMPTY: PhotoMetadata = {
  capturedAt: null,
  capturedOffset: null,
  gps: null,
  orientation: 1,
  make: null,
  model: null,
  lensModel: null,
  exifFound: false,
};

const EXIFR_OPTIONS: ExifrOptions = {
  exif: true,
  gps: true,
  tiff: true,
  xmp: false,
  icc: false,
  iptc: false,
  jfif: false,
  ihdr: false,
  mergeOutput: true,
  translateKeys: true,
  translateValues: false, // 회전 방향을 숫자로
  reviveValues: false, // 날짜를 글자 그대로 (시간대 왜곡 방지)
  sanitize: true,
};

type Raw = Record<string, unknown>;

async function tryParse(input: Buffer): Promise<Raw | null> {
  try {
    const r = (await exifr.parse(input, EXIFR_OPTIONS)) as Raw | undefined;
    if (!r || typeof r !== 'object') return null;
    const keys = Object.keys(r).filter((k) => k !== 'errors');
    return keys.length > 0 ? r : null;
  } catch {
    return null;
  }
}

const text = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const s = v.replace(/\0/g, '').trim();
  return s ? s : null;
};

/** "2026:03:14 10:21:05" → "2026-03-14T10:21:05" */
export function parseExifDate(v: unknown): string | null {
  const s = text(v);
  if (!s) return null;
  const m = /^(\d{4})[:\-](\d{2})[:\-](\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(s);
  if (!m) return null;
  const [, y, mo, d, h, mi, se = '00'] = m;
  if (y === '0000' || mo === '00' || d === '00') return null;
  const month = Number(mo);
  const day = Number(d);
  if (month < 1 || month > 12 || day < 1 || day > 31 || Number(h) > 23 || Number(mi) > 59 || Number(se) > 60) return null;
  return `${y}-${mo}-${d}T${h}:${mi}:${se}`;
}

export function parseOffset(v: unknown): string | null {
  const s = text(v);
  if (!s) return null;
  return /^[+\-]\d{2}:\d{2}$/.test(s) ? s : null;
}

/** [도, 분, 초] 또는 숫자 → 십진수 */
function toDecimal(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (Array.isArray(v) && v.length >= 1 && v.every((x) => typeof x === 'number' && Number.isFinite(x))) {
    const [d = 0, m = 0, s = 0] = v as number[];
    return d + m / 60 + s / 3600;
  }
  return null;
}

export function parseGps(raw: Raw): GpsPoint | null {
  let lat = toDecimal(raw.GPSLatitude);
  let lng = toDecimal(raw.GPSLongitude);
  if (lat === null || lng === null) return null;
  if (String(raw.GPSLatitudeRef ?? '').toUpperCase().startsWith('S')) lat = -Math.abs(lat);
  if (String(raw.GPSLongitudeRef ?? '').toUpperCase().startsWith('W')) lng = -Math.abs(lng);
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  if (lat === 0 && lng === 0) return null; // 위치를 못 잡은 기기가 남기는 값
  let alt = toDecimal(raw.GPSAltitude);
  if (alt !== null && (raw.GPSAltitudeRef === 1 || raw.GPSAltitudeRef === '1')) alt = -alt;
  const round = (n: number) => Math.round(n * 1e7) / 1e7;
  return { lat: round(lat), lng: round(lng), alt: alt === null ? null : Math.round(alt * 10) / 10 };
}

function toMetadata(raw: Raw): PhotoMetadata {
  const o = Number(raw.Orientation);
  return {
    capturedAt: parseExifDate(raw.DateTimeOriginal) ?? parseExifDate(raw.CreateDate),
    capturedOffset: parseOffset(raw.OffsetTimeOriginal) ?? parseOffset(raw.OffsetTime),
    gps: parseGps(raw),
    orientation: Number.isInteger(o) && o >= 1 && o <= 8 ? o : 1,
    make: text(raw.Make),
    model: text(raw.Model),
    lensModel: text(raw.LensModel),
    exifFound: true,
  };
}

/** 사진 파일에서 정보를 읽는다. 읽을 수 없으면 빈 정보를 돌려준다. */
export async function readPhotoMetadata(bytes: Buffer, kind: ImageKind): Promise<PhotoMetadata> {
  let raw = await tryParse(bytes);
  if (!raw && kind === 'heic') {
    const tiff = extractHeifExif(bytes);
    if (tiff) raw = await tryParse(tiff);
  }
  return raw ? toMetadata(raw) : { ...EMPTY };
}
