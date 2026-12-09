import { describe, expect, it } from 'vitest';
import { matchPlate } from '../../src/server/db/repo/plate-search';

const photo = (p: Partial<Parameters<typeof matchPlate>[0]>) => ({ tags: [], extraTags: [], detailTags: [], plateCaption: '', title: '', description: '', ocrText: '', ...p });

describe('17단계: 낱장 검색 — 키워드가 그 사진에 붙었는지', () => {
  it('키워드가 같으면 0순위, 안에 들어 있으면 1순위 (맞은 키워드를 돌려준다)', () => {
    expect(matchPlate(photo({ detailTags: ['셔터', '난간'] }), '셔터', null)).toEqual({ rank: 0, matched: ['셔터'] });
    expect(matchPlate(photo({ tags: ['셔터 개조'] }), '셔터', null)).toEqual({ rank: 1, matched: ['셔터 개조'] });
    // 동의어 → 표준 단어로
    expect(matchPlate(photo({ tags: ['노출콘크리트'] }), '노콘', '노출콘크리트')).toEqual({ rank: 0, matched: ['노출콘크리트'] });
    // 띄어쓰기·대소문자 무시
    expect(matchPlate(photo({ extraTags: ['Steel Pipe'] }), 'steelpipe', null)?.rank).toBe(0);
  });

  it('캡션·제목은 2순위, 설명·사진 속 글자는 3순위, 없으면 null', () => {
    expect(matchPlate(photo({ plateCaption: '1층 셔터 개조부' }), '셔터', null)).toEqual({ rank: 2, matched: [] });
    expect(matchPlate(photo({ ocrText: 'SHUTTER 셔터 수리' }), '셔터', null)).toEqual({ rank: 3, matched: [] });
    expect(matchPlate(photo({ tags: ['난간'] }), '셔터', null)).toBeNull();
    expect(matchPlate(photo({}), '  ', null)).toBeNull();
  });
});
