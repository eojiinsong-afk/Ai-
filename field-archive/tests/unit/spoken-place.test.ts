import { describe, expect, it } from 'vitest';
import { DOSSIER_SCHEMA, buildDossierPrompt, parseDossier } from '../../src/server/archivist/catalog';
import { cleanAddress } from '../../src/server/routes/books';
import { looksLikeAddress, needsPlaceLookup, placeQueries, spokenQueries } from '../../src/web/lib/place-name';

describe('15단계: 녹음에서 말한 주소 → 지도 검색어', () => {
  it('통합 분석 답 양식에 spokenPlace 가 있고, 답에서 읽어 낸다', () => {
    expect(DOSSIER_SCHEMA.required).toContain('spokenPlace');
    const p = buildDossierPrompt({ title: 't', visitYm: null, region: null, gps: null, classes: [], memo: '', hasAudio: true, plates: [], corrections: [] } as never);
    expect(p.system).toContain('spokenPlace');
    const a = parseDossier(JSON.stringify({ className: '시장', title: '세운상가', spokenPlace: '  서울 중구 청계천로 159 세운상가  ', plates: [] }), 0);
    expect(a.spokenPlace).toBe('서울 중구 청계천로 159 세운상가');
    expect(parseDossier(JSON.stringify({ plates: [] }), 0).spokenPlace).toBe('');
  });

  it('말한 장소는 뒤에 붙은 말을 떼고, 여러 곳이면 나눈다', () => {
    expect(spokenQueries('세운상가 앞')).toEqual(['세운상가']);
    expect(spokenQueries('을지로 157 근처에서')).toEqual(['을지로 157']);
    expect(spokenQueries('성수동 대림창고, 서울숲')).toEqual(['성수동 대림창고, 서울숲', '성수동 대림창고', '서울숲']);
    expect(spokenQueries('')).toEqual([]);
    expect(spokenQueries(null)).toEqual([]);
    expect(spokenQueries('무제')).toEqual([]);
  });

  it('주소처럼 보이면 주소 검색부터', () => {
    expect(looksLikeAddress('을지로 157')).toBe(true);
    expect(looksLikeAddress('청계천로159')).toBe(true);
    expect(looksLikeAddress('성수동2가 300-1')).toBe(true);
    expect(looksLikeAddress('서울 중구 을지로3가')).toBe(true);
    expect(looksLikeAddress('세운상가')).toBe(false);
    expect(looksLikeAddress('서울 종로구 세운상가')).toBe(true);
    expect(looksLikeAddress('리움미술관')).toBe(false);
  });

  it('검색어 순서: 말한 곳 → 레코드 이름 → 파일 이름', () => {
    expect(placeQueries('202604_공간 사옥 답사', ['경복궁_01.jpg'], '원서동 219')).toEqual(['원서동 219', '공간 사옥 답사', '공간 사옥', '경복궁']);
    // 레코드 이름이 '무제' 여도 말한 곳이 있으면 찾는다
    expect(placeQueries('무제', [], '세운상가')).toEqual(['세운상가']);
    // 접수할 때 저절로 붙는 이름은 장소로 찾지 않는다
    expect(placeQueries('접수 2026.12.09 03:06', [])).toEqual([]);
    expect(placeQueries('AirDrop 접수', [])).toEqual([]);
    expect(placeQueries('접수처 리모델링', [])).toEqual(['접수처 리모델링']);
  });

  it('이름으로 찾아 둔 추정 위치가 있어도, 녹음에서 말한 곳이 생기면 다시 찾는다', () => {
    const byName = { source: 'kakao-place', lat: 37.58, lng: 126.98, place: '공간사옥', query: '공간 사옥' };
    const qs = placeQueries('공간 사옥', [], '세운상가');
    expect(needsPlaceLookup(byName, qs)).toBe(false);
    expect(needsPlaceLookup(byName, qs, ['세운상가'])).toBe(true);
    const byVoice = { ...byName, query: '세운상가', from: 'voice' };
    expect(needsPlaceLookup(byVoice, qs, ['세운상가'])).toBe(false);
  });

  it('녹음으로 찾은 위치는 저장할 때 출처(from: voice)가 남는다', () => {
    const base = { region: '서울 중구 산림동', lat: 37.56685, lng: 126.99468, source: 'kakao-place', place: '서울 중구 을지로 157', query: '을지로 157', at: 't' };
    expect(cleanAddress({ ...base, from: 'voice' })).toMatchObject({ source: 'kakao-place', from: 'voice', query: '을지로 157' });
    expect(cleanAddress({ ...base, from: 'evil' })).not.toHaveProperty('from');
    expect(cleanAddress({ ...base, source: 'kakao', from: 'voice' })).not.toHaveProperty('from');
  });
});
