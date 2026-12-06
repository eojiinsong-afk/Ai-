/**
 * 사진 정보 읽기 — 촬영 시각, 위치, 회전 방향, 기종.
 * 정보가 없으면 빈칸(null)으로 두고, 오류로 멈추지 않는다.
 */
import exifr from 'exifr';

type ExifrOptions = Exclude<Parameters<typeof exifr.parse>[1], boolean | undefined | string[]>;
import type { ImageKind } from './detect';
import { extractHeifExif } from './heif-exif';
import type { GpsNote } from './gps-note';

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
  /** 위치를 읽은 결과 (없다면 그 이유) */
  gpsNote: GpsNote;
  /** 원본에 적힌 위치 값 그대로 (진단용, 짧게) — 없으면 null */
  gpsRaw: string | null;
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
  gpsNote: 'no_exif',
  gpsRaw: null,
};

const EXIFR_OPTIONS: ExifrOptions = {
  exif: true,
  gps: true,
  tiff: true,
  xmp: true, // 일부 카메라·편집 앱은 위치를 XMP 에만 적는다 (exif:GPSLatitude="37,33.95N")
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

/** 분수 글자 "5760/100" · 숫자 글자 → 숫자. 분모가 0 이면 null */
function num(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const t = v.trim();
  const frac = /^(-?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/.exec(t);
  if (frac) return Number(frac[2]) === 0 ? null : Number(frac[1]) / Number(frac[2]);
  return /^-?\d+(?:\.\d+)?$/.test(t) ? Number(t) : null;
}

/** 좌표 한 개 → { 십진수, 글자 안에 적힌 반구 } */
export function toDecimal(v: unknown): { value: number; hemi: string | null } | null {
  if (typeof v === 'number') return Number.isFinite(v) ? { value: v, hemi: null } : null;
  if (Array.isArray(v)) {
    // [도, 분, 초] — 분·초의 분모가 0 인 기기(값 없음)는 0 으로, 도는 꼭 있어야 한다
    const parts = v.map(num);
    if (parts[0] === null || parts[0] === undefined) return null;
    const [d, m, s] = [parts[0], parts[1] ?? 0, parts[2] ?? 0];
    return { value: Math.sign(d || 1) * (Math.abs(d) + Math.abs(m) / 60 + Math.abs(s) / 3600), hemi: null };
  }
  if (typeof v !== 'string') return null;
  const t = v.trim().toUpperCase();
  const hemi = /[NSEW]/.exec(t)?.[0] ?? null;
  // "37/1 33/1 5760/100", "37,33.9512N", "37 deg 33' 57.60\" N", "37°33'57.6\"N", "-33.86"
  const nums = t.replace(/[NSEW]/g, ' ').match(/-?\d+(?:\.\d+)?(?:\s*\/\s*\d+(?:\.\d+)?)?/g);
  if (!nums?.length) return null;
  const r = toDecimal(nums.slice(0, 3).map((x) => x.replace(/\s+/g, '')));
  return r ? { value: r.value, hemi } : null;
}

/** 반구 표시: 'S' · ['S'] · 'South' · 글자 코드 → 첫 글자 */
const refLetter = (v: unknown): string => {
  const x = Array.isArray(v) ? v[0] : v;
  if (typeof x === 'number') return String.fromCharCode(x).toUpperCase();
  return String(x ?? '').trim().charAt(0).toUpperCase();
};

export function parseGps(raw: Raw): GpsPoint | null {
  const la = toDecimal(raw.GPSLatitude);
  const lo = toDecimal(raw.GPSLongitude);
  let lat: number | null = null;
  let lng: number | null = null;
  if (la && lo) {
    const latRef = refLetter(raw.GPSLatitudeRef) || la.hemi || '';
    const lngRef = refLetter(raw.GPSLongitudeRef) || lo.hemi || '';
    lat = latRef === 'S' ? -Math.abs(la.value) : latRef === 'N' ? Math.abs(la.value) : la.value;
    lng = lngRef === 'W' ? -Math.abs(lo.value) : lngRef === 'E' ? Math.abs(lo.value) : lo.value;
  } else if (typeof raw.latitude === 'number' && typeof raw.longitude === 'number') {
    // exifr 가 직접 계산해 둔 값 (반구까지 반영됨)
    lat = raw.latitude;
    lng = raw.longitude;
  }
  if (lat === null || lng === null || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  if (lat === 0 && lng === 0) return null; // 위치를 못 잡은 기기가 남기는 값
  let alt = toDecimal(raw.GPSAltitude)?.value ?? null;
  if (alt !== null && (raw.GPSAltitudeRef === 1 || raw.GPSAltitudeRef === '1')) alt = -alt;
  const round = (n: number) => Math.round(n * 1e7) / 1e7;
  return { lat: round(lat), lng: round(lng), alt: alt === null ? null : Math.round(alt * 10) / 10 };
}

const short = (v: unknown) => {
  const s = Array.isArray(v) ? `[${v.join(', ')}]` : typeof v === 'object' && v ? JSON.stringify(v) : String(v);
  return s.length > 40 ? `${s.slice(0, 39)}…` : s;
};

/** 위치를 왜 못 읽었는지 + 원본 값 (photo:check · 조사서에 보여 준다) */
export function diagnoseGps(raw: Raw, gps: GpsPoint | null): { note: GpsNote; raw: string | null } {
  const keys = ['GPSLatitude', 'GPSLatitudeRef', 'GPSLongitude', 'GPSLongitudeRef', 'latitude', 'longitude'].filter((k) => raw[k] !== undefined && raw[k] !== null);
  const rawText = keys.length ? keys.map((k) => `${k}=${short(raw[k])}`).join('; ') : null;
  if (gps) return { note: 'ok', raw: rawText };
  const hasGpsBlock = Object.keys(raw).some((k) => /^GPS/.test(k)) || keys.length > 0;
  if (!hasGpsBlock) return { note: 'no_gps_tags', raw: null };
  const la = toDecimal(raw.GPSLatitude);
  const lo = toDecimal(raw.GPSLongitude);
  const hasLatLng = (raw.GPSLatitude !== undefined && raw.GPSLongitude !== undefined) || (typeof raw.latitude === 'number' && typeof raw.longitude === 'number');
  if (!hasLatLng) return { note: 'gps_no_fix', raw: rawText };
  if ((la && lo && la.value === 0 && lo.value === 0) || (raw.latitude === 0 && raw.longitude === 0)) return { note: 'zero', raw: rawText };
  return { note: 'invalid', raw: rawText };
}

function toMetadata(raw: Raw): PhotoMetadata {
  const o = Number(raw.Orientation);
  const gps = parseGps(raw);
  const diag = diagnoseGps(raw, gps);
  return {
    capturedAt: parseExifDate(raw.DateTimeOriginal) ?? parseExifDate(raw.CreateDate),
    capturedOffset: parseOffset(raw.OffsetTimeOriginal) ?? parseOffset(raw.OffsetTime),
    gps,
    orientation: Number.isInteger(o) && o >= 1 && o <= 8 ? o : 1,
    make: text(raw.Make),
    model: text(raw.Model),
    lensModel: text(raw.LensModel),
    exifFound: true,
    gpsNote: diag.note,
    gpsRaw: diag.raw,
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
