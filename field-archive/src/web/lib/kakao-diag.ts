/**
 * 카카오 지도·장소 검색이 왜 안 되는지 — 화면(NO GPS 칸, KAKAO DIAG 패널)과 브라우저 콘솔에 그대로 보여 줄 말.
 * 브라우저 없이 시험할 수 있게 계산만 한다.
 */
export type KakaoLoadFail = 'no_key' | 'script_error' | 'timeout' | 'no_kakao' | 'no_services';
export type PlaceSearchStatus = 'OK' | 'ZERO_RESULT' | 'ERROR' | 'TIMEOUT' | 'EXCEPTION';

export const LOAD_FAIL_TEXT: Record<KakaoLoadFail, string> = {
  no_key: '카카오 JavaScript 키가 없습니다 (.env 의 VITE_KAKAO_JS_KEY). 키를 넣고 npm start 로 다시 켜 주세요.',
  script_error:
    '카카오가 지도 스크립트를 거절했거나 인터넷이 끊겼습니다. ① 키가 JavaScript 키인지 ② 카카오 개발자 콘솔 → 플랫폼 → Web 사이트 도메인에 지금 주소가 있는지 ③ 제품 설정 → 카카오맵 → 사용 설정이 ON 인지 확인해 주세요.',
  timeout: '카카오 지도 응답이 10초 안에 오지 않았습니다 (인터넷·방화벽 확인).',
  no_kakao: '스크립트는 받았지만 kakao 객체가 없습니다. 키가 잘못됐거나 카카오맵 사용 설정이 꺼져 있을 수 있습니다.',
  no_services: '지도는 떴지만 장소 검색 도구(services)가 없습니다. 스크립트 주소에 libraries=services 가 빠졌습니다.',
};

/** 장소 검색 결과 상태 → 사람 말 */
export function placeStatusText(status: PlaceSearchStatus, query: string, count = 0): string {
  switch (status) {
    case 'OK':
      return count ? `"${query}" 검색 결과 ${count}곳 — 이름·주소가 맞는 곳 없음` : `"${query}" 검색 결과 없음`;
    case 'ZERO_RESULT':
      return `"${query}" 검색 결과 없음`;
    case 'ERROR':
      return `"${query}" 검색이 거절됨 (ERROR) — 사이트 도메인 등록·카카오맵 사용 설정·하루 사용량을 확인해 주세요`;
    case 'TIMEOUT':
      return `"${query}" 검색 응답 없음 (8초)`;
    default:
      return `"${query}" 검색 중 오류 (카카오 SDK 예외)`;
  }
}

export interface LookupOutcome {
  status: 'found' | 'not_found' | 'error' | 'no_query' | 'skipped';
  /** 화면에 보여 줄 한 줄 */
  message: string;
  tried: string[];
}

/** 레코드 하나의 이름 검색 결과를 모은다 (여러 검색어 중 하나라도 거절되면 'error') */
export function summarizeLookup(tries: Array<{ query: string; status: PlaceSearchStatus; count: number }>, found: { place: string; query: string; why: 'name' | 'address' } | null): LookupOutcome {
  const tried = tries.map((t) => t.query);
  if (found) return { status: 'found', message: `"${found.query}" → ${found.place}${found.why === 'address' ? ' (주소로 맞춤)' : ''}`, tried };
  if (!tries.length) return { status: 'no_query', message: '프로젝트·파일 이름에서 장소 이름을 찾지 못했습니다 (예: 202604_공간 사옥 답사)', tried };
  const bad = tries.find((t) => t.status === 'ERROR' || t.status === 'TIMEOUT' || t.status === 'EXCEPTION');
  if (bad) return { status: 'error', message: placeStatusText(bad.status, bad.query), tried };
  return { status: 'not_found', message: tries.map((t) => placeStatusText(t.status, t.query, t.count)).join(' / '), tried };
}
