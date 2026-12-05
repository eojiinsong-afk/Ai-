/** 사진 GPS 좌표를 화면 글자와 지도 위치로 바꾼다 */

export interface LatLng {
  lat: number;
  lng: number;
}

function dms(v: number, pos: string, neg: string): string {
  const a = Math.abs(v);
  const d = Math.floor(a);
  const mFull = (a - d) * 60;
  const m = Math.floor(mFull);
  const s = (mFull - m) * 60;
  // 59.95″ 처럼 반올림이 60 이 되면 한 칸 올린다
  const sTxt = s.toFixed(1) === '60.0' ? '0.0' : s.toFixed(1);
  const mm = s.toFixed(1) === '60.0' ? m + 1 : m;
  return `${d}°${String(mm).padStart(2, '0')}'${sTxt.padStart(4, '0')}"${v >= 0 ? pos : neg}`;
}

/** 37.566 / 126.978 → 37°33'57.6"N / 126°58'40.8"E */
export const toDms = (p: LatLng) => `${dms(p.lat, 'N', 'S')} / ${dms(p.lng, 'E', 'W')}`;
export const latDms = (lat: number) => dms(lat, 'N', 'S');

export function centroid(points: readonly LatLng[]): LatLng | null {
  if (!points.length) return null;
  return { lat: points.reduce((s, p) => s + p.lat, 0) / points.length, lng: points.reduce((s, p) => s + p.lng, 0) / points.length };
}

/**
 * 좌표들을 지도판 안의 % 위치로 (북쪽이 위). 가장자리에서 margin(%) 만큼 띄운다.
 * 점이 하나뿐이거나 모두 같은 곳이면 가운데.
 */
export function project(points: readonly LatLng[], margin = 14): Array<{ x: number; y: number }> {
  if (!points.length) return [];
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  const [minLat, maxLat] = [Math.min(...lats), Math.max(...lats)];
  const [minLng, maxLng] = [Math.min(...lngs), Math.max(...lngs)];
  const span = 100 - margin * 2;
  return points.map((p) => ({
    x: maxLng === minLng ? 50 : margin + ((p.lng - minLng) / (maxLng - minLng)) * span,
    y: maxLat === minLat ? 50 : margin + ((maxLat - p.lat) / (maxLat - minLat)) * span,
  }));
}
