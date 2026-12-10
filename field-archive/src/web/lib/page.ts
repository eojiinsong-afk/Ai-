/** 18단계: 큰 화면 둘 — `/` 랜딩(서류철), `/archive` 작업대(지도·모음·추가). 작업대 안쪽 주소는 예전처럼 #/… */
import { useSyncExternalStore } from 'react';

export type Page = 'landing' | 'archive';

const pageOf = (pathname: string): Page => (/^\/archive\/?$/.test(pathname) ? 'archive' : 'landing');

// 예전 주소(/#/book/…)로 들어오면 작업대로 보낸다
if (typeof window !== 'undefined' && pageOf(window.location.pathname) === 'landing' && /^#\//.test(window.location.hash)) {
  window.history.replaceState(null, '', `/archive${window.location.hash}`);
}

const subs = new Set<() => void>();
if (typeof window !== 'undefined') window.addEventListener('popstate', () => subs.forEach((f) => f()));
const subscribe = (cb: () => void) => {
  subs.add(cb);
  return () => void subs.delete(cb);
};

export const usePage = (): Page => useSyncExternalStore(subscribe, () => pageOf(window.location.pathname));

/** 새로고침 없이 화면 전환 (접수 대기 중인 사진은 메모리에 그대로 남는다) */
export function goPage(page: Page) {
  const to = page === 'archive' ? '/archive' : '/';
  if (window.location.pathname === to && !window.location.hash) return;
  window.history.pushState(null, '', to);
  subs.forEach((f) => f());
}
