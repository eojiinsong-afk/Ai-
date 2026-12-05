/** 아주 작은 주소 관리: #/ (서재), #/books/<id> (책) */
import { useSyncExternalStore } from 'react';

export type Route = { name: 'library' } | { name: 'book'; id: string };

function parse(hash: string): Route {
  const m = /^#\/books\/([^/?#]+)/.exec(hash);
  if (m) return { name: 'book', id: decodeURIComponent(m[1]!) };
  return { name: 'library' };
}

const subscribe = (cb: () => void) => {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
};

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  return parse(hash);
}

export function go(route: Route) {
  window.location.hash = route.name === 'book' ? `#/books/${encodeURIComponent(route.id)}` : '#/';
  window.scrollTo({ top: 0 });
}

export const bookHref = (id: string) => `#/books/${encodeURIComponent(id)}`;
