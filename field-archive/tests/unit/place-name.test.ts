import { describe, expect, it } from 'vitest';
import { pickPlaceWhy, estimatedPlace, filenameQueries, needsPlaceLookup, pickPlace, placeQueries, regionFromAddress, titleQueries } from '../../src/web/lib/place-name';

describe('이름으로 장소 찾기', () => {
  it('레코드 이름에서 날짜·기록용 말을 떼어 찾아 볼 말을 만든다', () => {
    expect(titleQueries('202604_공간 사옥 답사')).toEqual(['공간 사옥 답사', '공간 사옥']);
    expect(titleQueries('2026.04.12 리움미술관 기획전')).toEqual(['리움미술관 기획전', '리움미술관']);
    expect(titleQueries('국립현대미술관_서울관')).toEqual(['국립현대미술관 서울관']);
    expect(titleQueries('무제')).toEqual([]);
    expect(titleQueries('새 폴더')).toEqual([]);
    expect(titleQueries('무제 답사 노트')).toEqual([]);
  });

  it('파일 이름에서 자주 나온 한글 낱말을 고른다 (카메라 이름은 뺀다)', () => {
    expect(filenameQueries(['경복궁_01.jpg', '경복궁_02.jpg', 'IMG_2231.HEIC', '근정전-답사.jpg'])).toEqual(['경복궁', '근정전']);
    expect(filenameQueries(['IMG_0001.jpg', 'DSC0002.JPG'])).toEqual([]);
    expect(placeQueries('서울로 7017 산책', ['서울로7017_야경.jpg'])).toContain('서울로 7017');
  });

  it('검색 결과는 이름이 맞을 때만 믿는다', () => {
    const r = (place_name: string) => ({ place_name, address_name: '서울 종로구 원서동 219', x: '126.98', y: '37.58' });
    expect(pickPlace('공간 사옥', [r('카페 공간'), r('아라리오뮤지엄 인 스페이스 (구 공간사옥)')])?.place_name).toBe('아라리오뮤지엄 인 스페이스 (구 공간사옥)');
    expect(pickPlace('리움미술관', [r('삼성미술관 리움')])).toBeNull();
    expect(pickPlace('리움미술관', [r('리움')])?.place_name).toBe('리움');
    expect(pickPlace('경복궁', [{ ...r('경복궁'), x: 'NaN' }])).toBeNull();
    // 이름은 다르지만 동네 이름이 주소에 맞으면 받는다 (2순위)
    const eulji = { place_name: '을지면옥', address_name: '서울 중구 입정동 177', road_address_name: '서울 중구 을지로 지하 3', x: '126.99', y: '37.566' };
    expect(pickPlaceWhy('을지로 골목', [eulji])).toMatchObject({ why: 'address' });
    // '골목' 같은 일반 낱말만 주소에 맞는 건 받지 않는다
    expect(pickPlaceWhy('골목 산책길', [{ ...eulji, address_name: '서울 골목동' }])).toBeNull();
  });

  it('주소는 동네까지만, 다시 찾을지 판단, 저장값 읽기', () => {
    expect(regionFromAddress('서울 종로구 원서동 219')).toBe('서울 종로구 원서동');
    expect(regionFromAddress('제주특별자치도 서귀포시 안덕면 산방로 762')).toBe('제주특별자치도 서귀포시 안덕면');
    const saved = { source: 'kakao-place', region: '서울 종로구 원서동', lat: 37.58, lng: 126.98, place: '공간사옥', query: '공간 사옥' };
    expect(needsPlaceLookup(null, ['공간 사옥'])).toBe(true);
    expect(needsPlaceLookup(saved, ['공간 사옥 답사', '공간 사옥'])).toBe(false);
    expect(needsPlaceLookup(saved, ['리움'])).toBe(true); // 이름이 바뀌면 다시
    expect(needsPlaceLookup(null, [])).toBe(false);
    expect(needsPlaceLookup({ ...saved, source: 'kakao' }, ['공간 사옥'])).toBe(true);
    expect(estimatedPlace(saved)).toEqual({ lat: 37.58, lng: 126.98, place: '공간사옥', query: '공간 사옥' });
    expect(estimatedPlace({ ...saved, source: 'kakao' })).toBeNull();
    expect(estimatedPlace({ ...saved, lat: '37' })).toBeNull();
  });
});
