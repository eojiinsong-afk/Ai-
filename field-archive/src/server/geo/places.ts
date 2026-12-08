/**
 * 12단계: 소재지 좌표 — 지도에 찍을 문헌철마다의 위치를 서버에서 한 번에 계산한다.
 *  1) 직접 입력한 좌표 (books.geo_lat/geo_lng)
 *  2) 사진 EXIF GPS 의 가운데 (사진 수 제한 없이 전부)
 *  3) 카카오 이름 검색으로 찾은 추정 위치 (location_address_json.source = 'kakao-place')
 * 숫자가 글자로 저장됐거나, 위도·경도가 뒤바뀐 경우(한국 범위로 판단)도 바로잡는다.
 */
import type { Db } from '../db/db';

export interface LatLng {
  lat: number;
  lng: number;
}

export type PlaceSource = 'manual' | 'exif' | 'name';

export interface BookPlace extends LatLng {
  bookId: string;
  source: PlaceSource;
  /** GPS 가 있는 사진 수 (exif 일 때) */
  count: number;
  /** 지도에서 열 때 먼저 볼 사진 */
  firstPhotoId: string | null;
  /** 카카오 이름 검색 결과 (name 일 때) */
  place?: string;
  query?: string;
}

const inKorea = (p: LatLng) => p.lat >= 32 && p.lat <= 39.5 && p.lng >= 123 && p.lng <= 132.5;

/** 아무 값 두 개 → 올바른 위도·경도 (글자 숫자 허용, 뒤바뀜 바로잡기). 못 쓰면 null */
export function normalizeLatLng(latRaw: unknown, lngRaw: unknown): LatLng | null {
  const lat = typeof latRaw === 'string' ? Number(latRaw.trim()) : latRaw;
  const lng = typeof lngRaw === 'string' ? Number(lngRaw.trim()) : lngRaw;
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat === 0 && lng === 0) return null;
  let p = { lat, lng };
  const swapped = { lat: lng, lng: lat };
  // 위도는 ±90 을 넘을 수 없다 → 넘으면 뒤바뀐 것. 한국 범위면 한국 쪽으로 맞춘다
  if (Math.abs(p.lat) > 90 && Math.abs(swapped.lat) <= 90) p = swapped;
  else if (!inKorea(p) && inKorea(swapped)) p = swapped;
  if (Math.abs(p.lat) > 90 || Math.abs(p.lng) > 180) return null;
  return { lat: Math.round(p.lat * 1e6) / 1e6, lng: Math.round(p.lng * 1e6) / 1e6 };
}

/**
 * 사람이 적은 좌표 글자 → 위도·경도.
 * "37.4563, 126.7052" · "37.4563 126.7052" · "37.4563,126.7052" · "위도 37.4563 경도 126.7052" 를 받는다.
 */
export function parseCoordText(text: string): LatLng | null {
  const nums = (text ?? '').match(/-?\d+(?:\.\d+)?/g);
  if (!nums || nums.length !== 2) return null;
  return normalizeLatLng(Number(nums[0]), Number(nums[1]));
}

export function bookPlaces(db: Db): BookPlace[] {
  const books = db.prepare('SELECT id, geo_lat, geo_lng, location_address_json FROM books').all() as Array<Record<string, unknown>>;
  const photos = db
    .prepare(
      `SELECT id, book_id, json_extract(metadata_json, '$.gps.lat') AS lat, json_extract(metadata_json, '$.gps.lng') AS lng
       FROM archive_photos ORDER BY captured_at IS NULL, captured_at, seq`,
    )
    .all() as Array<{ id: string; book_id: string; lat: unknown; lng: unknown }>;
  const firstPhoto = new Map<string, string>();
  const gps = new Map<string, { pts: LatLng[]; first: string }>();
  for (const p of photos) {
    if (!firstPhoto.has(p.book_id)) firstPhoto.set(p.book_id, p.id);
    const g = normalizeLatLng(p.lat, p.lng);
    if (!g) continue;
    const e = gps.get(p.book_id);
    if (e) e.pts.push(g);
    else gps.set(p.book_id, { pts: [g], first: p.id });
  }
  const out: BookPlace[] = [];
  for (const b of books) {
    const id = String(b.id);
    const manual = b.geo_lat === null || b.geo_lat === undefined ? null : normalizeLatLng(b.geo_lat, b.geo_lng);
    if (manual) {
      out.push({ bookId: id, ...manual, source: 'manual', count: gps.get(id)?.pts.length ?? 0, firstPhotoId: gps.get(id)?.first ?? firstPhoto.get(id) ?? null });
      continue;
    }
    const g = gps.get(id);
    if (g) {
      const lat = g.pts.reduce((s, p) => s + p.lat, 0) / g.pts.length;
      const lng = g.pts.reduce((s, p) => s + p.lng, 0) / g.pts.length;
      out.push({ bookId: id, lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6, source: 'exif', count: g.pts.length, firstPhotoId: g.first });
      continue;
    }
    let addr: Record<string, unknown> | null = null;
    try {
      addr = b.location_address_json ? (JSON.parse(String(b.location_address_json)) as Record<string, unknown>) : null;
    } catch {
      addr = null;
    }
    if (addr?.source === 'kakao-place') {
      const e = normalizeLatLng(addr.lat, addr.lng);
      if (e) out.push({ bookId: id, ...e, source: 'name', count: 0, firstPhotoId: firstPhoto.get(id) ?? null, place: typeof addr.place === 'string' ? addr.place : '', query: typeof addr.query === 'string' ? addr.query : '' });
    }
  }
  return out;
}
