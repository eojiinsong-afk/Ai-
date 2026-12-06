/**
 * 아주 작은 주소 관리
 *  #/            01 TABLE  (프로젝트 사진 더미 테이블)
 *  #/books/<id>  02 SCANS  (그 프로젝트의 사진)
 *  #/tracks      02 SCANS  (모든 사진 · 검색 결과)
 *  #/map         03 MAP
 */
import { useSyncExternalStore } from 'react';

export type Route = { name: 'library' } | { name: 'book'; id: string } | { name: 'tracks' } | { name: 'map' };

export function parse(hash: string): Route {
  const m = /^#\/books\/([^/?#]+)/.exec(hash);
  if (m) return { name: 'book', id: decodeURIComponent(m[1]!) };
  if (/^#\/tracks\b/.test(hash)) return { name: 'tracks' };
  if (/^#\/map\b/.test(hash)) return { name: 'map' };
  return { name: 'library' };
}

// 화면이 바뀌면 맨 위부터 (링크로 옮겨 가도)
if (typeof window !== 'undefined') window.addEventListener('hashchange', () => window.scrollTo({ top: 0 }));

const subscribe = (cb: () => void) => {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
};

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  return parse(hash);
}

export const hrefOf = (route: Route) =>
  route.name === 'book' ? `#/books/${encodeURIComponent(route.id)}` : route.name === 'tracks' ? '#/tracks' : route.name === 'map' ? '#/map' : '#/';

export function go(route: Route) {
  if (window.location.hash !== hrefOf(route)) window.location.hash = hrefOf(route);
  window.scrollTo({ top: 0 });
}

export const bookHref = (id: string) => hrefOf({ name: 'book', id });
