/**
 * 카카오 지도 SDK 불러오기 — 키가 있을 때만, 한 번만. 못 불러오면(인터넷·도메인 등록 문제) 도식 지도판으로 돌아간다.
 * 쓰는 부분만 타입을 적어 둔다.
 */
import { type KakaoLoadFail, LOAD_FAIL_TEXT, type PlaceSearchStatus } from './kakao-diag';
import type { PlaceResult } from './place-name';

export interface KLatLng {
  getLat(): number;
  getLng(): number;
}
export interface KPoint {
  x: number;
  y: number;
}
export interface KBounds {
  extend(p: KLatLng): void;
}
export interface KMap {
  setCursor?(cursor: string): void;
  getLevel(): number;
  setLevel(level: number, opts?: { animate?: boolean | { duration: number } }): void;
  setBounds(b: KBounds, top?: number, right?: number, bottom?: number, left?: number): void;
  panTo(p: KLatLng): void;
  getCenter(): KLatLng;
  relayout(): void;
  getProjection(): { containerPointFromCoords(p: KLatLng): KPoint };
}
export interface KSize {
  width: number;
  height: number;
}
export interface KMarkerImage {
  readonly __image?: true;
}
export interface KMarker {
  setMap(map: KMap | null): void;
  setImage(image: KMarkerImage): void;
  setPosition(p: KLatLng): void;
  setZIndex(z: number): void;
  setTitle(t: string): void;
}
/** 지도 클릭 이벤트 */
export interface KMouseEvent {
  latLng: KLatLng;
}
export interface KakaoMaps {
  load(cb: () => void): void;
  Map: new (el: HTMLElement, opts: { center: KLatLng; level: number }) => KMap;
  LatLng: new (lat: number, lng: number) => KLatLng;
  LatLngBounds: new () => KBounds;
  Size: new (width: number, height: number) => KSize;
  Point: new (x: number, y: number) => KPoint;
  MarkerImage: new (src: string, size: KSize, opts?: { offset?: KPoint }) => KMarkerImage;
  Marker: new (opts: { position: KLatLng; map?: KMap; image?: KMarkerImage; title?: string; clickable?: boolean; zIndex?: number }) => KMarker;
  event: {
    addListener(target: unknown, type: string, fn: (e?: KMouseEvent) => void): void;
    removeListener(target: unknown, type: string, fn: (e?: KMouseEvent) => void): void;
  };
  services: {
    Geocoder: new () => {
      addressSearch?(query: string, cb: (result: Array<{ address_name: string; x: string; y: string }>, status: string) => void): void;
      coord2RegionCode(lng: number, lat: number, cb: (result: Array<{ region_type: string; region_1depth_name: string; region_2depth_name: string; region_3depth_name: string }>, status: string) => void): void;
    };
    Places: new () => {
      keywordSearch(query: string, cb: (result: PlaceResult[], status: string) => void, opts?: { size?: number }): void;
    };
    Status: { OK: string; ZERO_RESULT?: string };
  };
}

declare global {
  interface Window {
    kakao?: { maps: KakaoMaps };
  }
}

/** 카카오 실패 원인을 콘솔에도 남긴다 (개발자 도구 → Console 에서 [field-archive/kakao] 로 찾기) */
export function kakaoLog(level: 'info' | 'warn', ...args: unknown[]) {
  console[level]('[field-archive/kakao]', ...args);
}

export class KakaoLoadError extends Error {
  constructor(readonly code: KakaoLoadFail) {
    super(LOAD_FAIL_TEXT[code]);
  }
}

/** 카카오 장소 검색 한 번 — 결과와 상태(OK · ZERO_RESULT · ERROR · TIMEOUT · EXCEPTION)를 함께 */
export function searchPlacesDetailed(maps: KakaoMaps, query: string, timeoutMs = 8000): Promise<{ status: PlaceSearchStatus; results: PlaceResult[] }> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve({ status: 'TIMEOUT', results: [] }), timeoutMs);
    try {
      new maps.services.Places().keywordSearch(
        query,
        (result, status) => {
          window.clearTimeout(timer);
          const st = (status === maps.services.Status.OK ? 'OK' : status === 'ZERO_RESULT' || status === maps.services.Status.ZERO_RESULT ? 'ZERO_RESULT' : 'ERROR') as PlaceSearchStatus;
          resolve({ status: st, results: st === 'OK' && Array.isArray(result) ? result : [] });
        },
        { size: 8 },
      );
    } catch (err) {
      window.clearTimeout(timer);
      kakaoLog('warn', '장소 검색 예외', query, err);
      resolve({ status: 'EXCEPTION', results: [] });
    }
  });
}

/** 예전 이름 (결과만) */
export async function searchPlaces(maps: KakaoMaps, query: string, timeoutMs = 8000): Promise<PlaceResult[]> {
  return (await searchPlacesDetailed(maps, query, timeoutMs)).results;
}

/** 주소 검색 ("성수동", "을지로3가") — 장소 이름으로 못 찾았을 때 */
export function searchAddress(maps: KakaoMaps, query: string, timeoutMs = 8000): Promise<{ status: PlaceSearchStatus; results: PlaceResult[] }> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve({ status: 'TIMEOUT', results: [] }), timeoutMs);
    try {
      const g = new maps.services.Geocoder();
      if (!g.addressSearch) return resolve({ status: 'EXCEPTION', results: [] });
      g.addressSearch(query, (result, status) => {
        window.clearTimeout(timer);
        const st = (status === maps.services.Status.OK ? 'OK' : status === 'ZERO_RESULT' ? 'ZERO_RESULT' : 'ERROR') as PlaceSearchStatus;
        resolve({ status: st, results: st === 'OK' ? result.map((r) => ({ place_name: r.address_name, address_name: r.address_name, x: r.x, y: r.y })) : [] });
      });
    } catch {
      window.clearTimeout(timer);
      resolve({ status: 'EXCEPTION', results: [] });
    }
  });
}

/** 지도 불러오기 상태 (KAKAO DIAG 패널이 보여 준다) */
export const kakaoLoadState: { state: 'idle' | 'loading' | 'ok' | 'fail'; code: KakaoLoadFail | null; at: number | null; ms: number | null } = { state: 'idle', code: null, at: null, ms: null };

let pending: Promise<KakaoMaps> | null = null;

export function loadKakao(key: string, timeoutMs = 10_000): Promise<KakaoMaps> {
  if (window.kakao?.maps?.Map) return Promise.resolve(window.kakao.maps);
  if (pending) return pending;
  const started = performance.now();
  Object.assign(kakaoLoadState, { state: 'loading', code: null, at: Date.now(), ms: null });
  pending = new Promise<KakaoMaps>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(key)}&autoload=false&libraries=services`;
    s.async = true;
    const timer = window.setTimeout(() => fail('timeout'), timeoutMs);
    const fail = (code: KakaoLoadFail) => {
      window.clearTimeout(timer);
      s.remove();
      pending = null; // 다음에 화면을 열 때 다시 시도
      Object.assign(kakaoLoadState, { state: 'fail', code, ms: Math.round(performance.now() - started) });
      kakaoLog('warn', `지도 불러오기 실패 (${code}) — ${LOAD_FAIL_TEXT[code]}`, { origin: location.origin, keyHead: `${key.slice(0, 4)}…` });
      reject(new KakaoLoadError(code));
    };
    s.onerror = () => fail('script_error');
    s.onload = () => {
      const maps = window.kakao?.maps;
      if (!maps) return fail('no_kakao');
      maps.load(() => {
        if (!maps.services?.Places) return fail('no_services');
        window.clearTimeout(timer);
        Object.assign(kakaoLoadState, { state: 'ok', code: null, ms: Math.round(performance.now() - started) });
        kakaoLog('info', `지도 준비됨 (${kakaoLoadState.ms}ms) · 장소 검색 도구 있음 · 지금 주소 ${location.origin}`);
        resolve(maps);
      });
    };
    document.head.appendChild(s);
  });
  return pending;
}
