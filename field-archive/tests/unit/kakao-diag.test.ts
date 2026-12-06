import { describe, expect, it } from 'vitest';
import { LOAD_FAIL_TEXT, placeStatusText, summarizeLookup } from '../../src/web/lib/kakao-diag';

describe('카카오 진단 문구', () => {
  it('불러오기 실패 원인마다 고칠 곳을 알려 준다', () => {
    expect(LOAD_FAIL_TEXT.script_error).toContain('사이트 도메인');
    expect(LOAD_FAIL_TEXT.script_error).toContain('카카오맵 → 사용 설정');
    expect(LOAD_FAIL_TEXT.no_services).toContain('libraries=services');
    expect(LOAD_FAIL_TEXT.no_key).toContain('VITE_KAKAO_JS_KEY');
  });

  it('검색 상태를 사람 말로', () => {
    expect(placeStatusText('ZERO_RESULT', '공간 사옥')).toBe('"공간 사옥" 검색 결과 없음');
    expect(placeStatusText('ERROR', '공간 사옥')).toContain('거절됨 (ERROR)');
    expect(placeStatusText('OK', '공간 사옥', 3)).toContain('3곳');
  });

  it('레코드 하나의 검색 결과 모으기: 찾음 / 거절 우선 / 결과 없음 / 검색어 없음', () => {
    expect(summarizeLookup([{ query: 'a b', status: 'OK', count: 2 }], { place: '아라리오', query: 'a b', why: 'address' })).toMatchObject({ status: 'found', message: '"a b" → 아라리오 (주소로 맞춤)' });
    expect(summarizeLookup([{ query: 'x', status: 'ZERO_RESULT', count: 0 }, { query: 'y', status: 'ERROR', count: 0 }], null).status).toBe('error');
    const nf = summarizeLookup([{ query: 'x', status: 'ZERO_RESULT', count: 0 }], null);
    expect(nf).toMatchObject({ status: 'not_found', tried: ['x'] });
    expect(summarizeLookup([], null).status).toBe('no_query');
  });
});
