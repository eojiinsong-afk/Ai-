/**
 * 카카오 지도 SDK 불러오기 — 키가 있을 때만, 한 번만. 못 불러오면(인터넷·도메인 등록 문제) 도식 지도판으로 돌아간다.
 * 쓰는 부분만 타입을 적어 둔다.
 */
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
  getLevel(): number;
  setLevel(level: number, opts?: { animate?: boolean | { duration: number } }): void;
  setBounds(b: KBounds, top?: number, right?: number, bottom?: number, left?: number): void;
  panTo(p: KLatLng): void;
  getCenter(): KLatLng;
  relayout(): void;
  getProjection(): { containerPointFromCoords(p: KLatLng): KPoint };
}
export interface KakaoMaps {
  load(cb: () => void): void;
  Map: new (el: HTMLElement, opts: { center: KLatLng; level: number }) => KMap;
  LatLng: new (lat: number, lng: number) => KLatLng;
  LatLngBounds: new () => KBounds;
  event: { addListener(target: unknown, type: string, fn: () => void): void; removeListener(target: unknown, type: string, fn: () => void): void };
  services: {
    Geocoder: new () => {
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

/** 카카오 장소 검색 한 번 — 결과가 없거나 실패하면 빈 목록 */
export function searchPlaces(maps: KakaoMaps, query: string, timeoutMs = 8000): Promise<PlaceResult[]> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve([]), timeoutMs);
    try {
      new maps.services.Places().keywordSearch(
        query,
        (result, status) => {
          window.clearTimeout(timer);
          resolve(status === maps.services.Status.OK && Array.isArray(result) ? result : []);
        },
        { size: 5 },
      );
    } catch {
      window.clearTimeout(timer);
      resolve([]);
    }
  });
}

let pending: Promise<KakaoMaps> | null = null;

export function loadKakao(key: string, timeoutMs = 10_000): Promise<KakaoMaps> {
  if (window.kakao?.maps?.Map) return Promise.resolve(window.kakao.maps);
  if (pending) return pending;
  pending = new Promise<KakaoMaps>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(key)}&autoload=false&libraries=services`;
    s.async = true;
    const timer = window.setTimeout(() => fail(new Error('카카오 지도 응답이 없습니다')), timeoutMs);
    const fail = (err: Error) => {
      window.clearTimeout(timer);
      s.remove();
      pending = null; // 다음에 화면을 열 때 다시 시도
      reject(err);
    };
    s.onerror = () => fail(new Error('카카오 지도를 불러오지 못했습니다'));
    s.onload = () => {
      const maps = window.kakao?.maps;
      if (!maps) return fail(new Error('카카오 지도 키 또는 사이트 도메인을 확인해 주세요'));
      maps.load(() => {
        window.clearTimeout(timer);
        resolve(maps);
      });
    };
    document.head.appendChild(s);
  });
  return pending;
}
