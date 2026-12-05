/**
 * 지도 계산 — 가까운 핀 묶기, 동네 이름, 거리. 화면·카카오 SDK 와 떨어져 있어 시험하기 쉽다.
 */
import type { LatLng } from './geo';

export interface ScreenPoint {
  id: string;
  x: number;
  y: number;
}

export interface PinCluster {
  ids: string[];
  /** 묶음의 가운데 (화면 px) */
  x: number;
  y: number;
}

/**
 * 화면에서 radius(px) 안에 겹치는 핀을 하나로 묶는다.
 * 앞에 온 점부터 차례로 — 이미 있는 묶음의 가운데와 가까우면 그 묶음에 넣고 가운데를 다시 잡는다.
 * 같은 입력이면 늘 같은 결과 (줌을 바꿔도 깜빡이지 않게).
 */
export function clusterPoints(points: readonly ScreenPoint[], radius: number): PinCluster[] {
  const out: Array<PinCluster & { sx: number; sy: number }> = [];
  const r2 = radius * radius;
  for (const p of points) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    let best: (typeof out)[number] | null = null;
    let bestD = Infinity;
    for (const c of out) {
      const d = (c.x - p.x) ** 2 + (c.y - p.y) ** 2;
      if (d <= r2 && d < bestD) {
        best = c;
        bestD = d;
      }
    }
    if (best) {
      best.ids.push(p.id);
      best.sx += p.x;
      best.sy += p.y;
      best.x = best.sx / best.ids.length;
      best.y = best.sy / best.ids.length;
    } else out.push({ ids: [p.id], x: p.x, y: p.y, sx: p.x, sy: p.y });
  }
  // 가운데가 옮겨 가면서 묶음끼리 겹칠 수 있다 → 반경 안의 묶음은 다시 합친다
  for (let merged = true; merged; ) {
    merged = false;
    outer: for (let i = 0; i < out.length; i++) {
      for (let j = i + 1; j < out.length; j++) {
        const a = out[i]!;
        const b = out[j]!;
        if ((a.x - b.x) ** 2 + (a.y - b.y) ** 2 <= r2) {
          a.ids.push(...b.ids);
          a.sx += b.sx;
          a.sy += b.sy;
          a.x = a.sx / a.ids.length;
          a.y = a.sy / a.ids.length;
          out.splice(j, 1);
          merged = true;
          break outer;
        }
      }
    }
  }
  return out.map(({ ids, x, y }) => ({ ids, x, y }));
}

/** 두 좌표 사이 거리 (m) */
export function distanceM(a: LatLng, b: LatLng): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** 좌표들을 모두 담는 상자 */
export function boundsOf(points: readonly LatLng[]): { sw: LatLng; ne: LatLng } | null {
  if (!points.length) return null;
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  return { sw: { lat: Math.min(...lats), lng: Math.min(...lngs) }, ne: { lat: Math.max(...lats), lng: Math.max(...lngs) } };
}

/** 묶음 안 레코드들이 사실상 한곳인지 (더 확대해도 안 갈라지면 목록으로) */
export const sameSpot = (points: readonly LatLng[], withinM = 40) => points.every((p) => distanceM(p, points[0]!) <= withinM);

const SIDO: Record<string, string> = {
  서울특별시: '서울',
  부산광역시: '부산',
  대구광역시: '대구',
  인천광역시: '인천',
  광주광역시: '광주',
  대전광역시: '대전',
  울산광역시: '울산',
  세종특별자치시: '세종',
  경기도: '경기',
  강원도: '강원',
  강원특별자치도: '강원',
  충청북도: '충북',
  충청남도: '충남',
  전라북도: '전북',
  전북특별자치도: '전북',
  전라남도: '전남',
  경상북도: '경북',
  경상남도: '경남',
  제주특별자치도: '제주',
};

/** 카카오 행정구역 → 짧은 동네 이름: '서울특별시 종로구 원서동' → '서울 종로구 원서동' */
export function shortRegion(r1: string, r2: string, r3: string): string {
  return [SIDO[r1.trim()] ?? r1.trim(), r2.trim(), r3.trim()].filter(Boolean).join(' ');
}

export interface StoredAddress {
  region: string;
  lat: number;
  lng: number;
}

/** 레코드에 저장된 동네 이름 */
export function regionOf(addr: unknown): string | null {
  const r = (addr as { region?: unknown } | null | undefined)?.region;
  return typeof r === 'string' && r.trim() ? r.trim() : null;
}

/** 동네 이름을 (다시) 찾아야 하는지: 없거나, 사진이 바뀌어 가운데가 250m 넘게 움직였을 때 */
export function needsGeocode(addr: unknown, center: LatLng, movedM = 250): boolean {
  const a = addr as Partial<StoredAddress> | null | undefined;
  if (!a || !regionOf(a) || !Number.isFinite(a.lat) || !Number.isFinite(a.lng)) return true;
  return distanceM({ lat: a.lat!, lng: a.lng! }, center) > movedM;
}
