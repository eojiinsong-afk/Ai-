/**
 * 아주 작은 주소 관리
 *  #/            01 TABLE  (프로젝트 사진 더미 테이블)
 *  #/books/<id>  02 SCANS  (그 프로젝트의 사진)
 *  #/tracks      02 SCANS  (모든 사진 · 검색 결과)
 *  #/map         03 MAP
 *  #/intake      접수 (빨강)
 *  #/training    확인 · AI 훈련
 *  #/output      출력 (초록)
 */

export type Route =
  | { name: 'library' }
  | { name: 'book'; id: string }
  | { name: 'tracks' }
  | { name: 'map' }
  | { name: 'intake' }
  | { name: 'training' }
  | { name: 'output' };

/** 12단계: 위쪽 세 원 — 접수 / 확인 / 출력 */
export type Section = 'intake' | 'view' | 'output';
export const sectionOf = (r: Route): Section => (r.name === 'intake' ? 'intake' : r.name === 'output' ? 'output' : 'view');

export function parse(hash: string): Route {
  const m = /^#\/books\/([^/?#]+)/.exec(hash);
  if (m) return { name: 'book', id: decodeURIComponent(m[1]!) };
  if (/^#\/tracks\b/.test(hash)) return { name: 'tracks' };
  if (/^#\/map\b/.test(hash)) return { name: 'map' };
  if (/^#\/intake\b/.test(hash)) return { name: 'intake' };
  if (/^#\/training\b/.test(hash)) return { name: 'training' };
  if (/^#\/output\b/.test(hash)) return { name: 'output' };
  return { name: 'library' };
}


export const hrefOf = (route: Route) => (route.name === 'book' ? `#/books/${encodeURIComponent(route.id)}` : route.name === 'library' ? '#/' : `#/${route.name}`);
