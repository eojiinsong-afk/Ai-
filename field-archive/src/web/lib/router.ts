/** 주소 관리 (브라우저 쪽). 순수 계산은 routes.ts */
import { useSyncExternalStore } from 'react';
import { hrefOf, parse, type Route } from './routes';

export { hrefOf, parse, sectionOf, type Route, type Section } from './routes';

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


export function go(route: Route) {
  if (window.location.hash !== hrefOf(route)) window.location.hash = hrefOf(route);
  window.scrollTo({ top: 0 });
}

export const bookHref = (id: string) => hrefOf({ name: 'book', id });
