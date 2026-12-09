import { describe, expect, it } from 'vitest';
import { annotate, placeWords } from '../../src/web/lib/annotate';

const marks = (text: string, ctx = {}) => annotate(text, ctx).filter((s) => s.k).map((s) => `${s.k}:${s.t}`);

describe('13단계 YAMP 주석', () => {
  it('조각을 이으면 원문 그대로', () => {
    const t = '1968년 서울 종로구 청계천로에 지어진 세운상가는 공중보행교로 이어진다.';
    expect(annotate(t, { keywords: ['세운상가', '보행교'] }).map((s) => s.t).join('')).toBe(t);
  });

  it('날짜 · 지명 · 건축 용어를 가른다', () => {
    const t = '1968년 서울 종로구 청계천로에 지어진 세운상가는 공중보행교로 이어진다.';
    expect(marks(t, { keywords: ['세운상가', '보행교'] })).toEqual(['date:1968년', 'place:서울 종로구 청계천로', 'kw:세운상가', 'kw:보행교']);
  });

  it('청구기호 · 날짜 · 시각은 형광펜', () => {
    expect(marks('540.시장-2612-01 / 2026.12.09 14:05')).toEqual(['date:540.시장-2612-01', 'date:2026.12.09', 'date:14:05']);
    expect(marks('1960년대 후반, 1970s 상가')).toEqual(['date:1960년대', 'date:1970s']);
  });

  it('흔한 낱말 속 "구"는 지명으로 보지 않는다', () => {
    expect(marks('출입구 옆 연구실, 마포구 골목')).toEqual(['place:마포구']);
  });

  it('겹치면 날짜 > 지명 > 용어', () => {
    // '서울' 은 지명, 키워드에도 있지만 지명이 이긴다
    expect(marks('서울역 고가', { keywords: ['서울', '고가'] })).toEqual(['place:서울', 'kw:고가']);
  });

  it('문헌철 소재지 낱말을 지명으로 쓴다', () => {
    const places = placeWords('충남 공주시 반죽동 (추정)', null);
    expect(places).toEqual(['충남', '공주시', '반죽동']);
    expect(marks('반죽동 시장 골목의 아케이드', { places, keywords: ['아케이드', '시장'] })).toEqual(['place:반죽동', 'kw:시장', 'kw:아케이드']);
  });

  it('빈 글', () => {
    expect(annotate('')).toEqual([]);
  });
});

import { fanOffset, FOLDER_TONES, folderTone, matchFolder, tabStep } from '../../src/web/lib/folders';

describe('13단계 서류철 더미', () => {
  it('손 올린 서류철 아래 것만 내려간다', () => {
    expect([0, 1, 2, 3].map((i) => fanOffset(i, 1, 150))).toEqual([0, 0, 150, 150]);
    expect([0, 1, 2].map((i) => fanOffset(i, null, 150))).toEqual([0, 0, 0]);
  });
  it('분류마다 늘 같은 종이 색 · 미분류는 회색', () => {
    expect(folderTone('시장')).toBe(folderTone('시장'));
    expect(folderTone(null)).toBe(FOLDER_TONES[FOLDER_TONES.length - 1]);
    expect(FOLDER_TONES.slice(0, -1)).toContain(folderTone('창고'));
  });
  it('색인 탭은 4칸 계단', () => {
    expect([0, 1, 2, 3, 4].map(tabStep)).toEqual([0, 22, 44, 66, 0]);
  });
  it('검색: 청구기호 · 초록 · 디테일 · 메모, 낱말 모두', () => {
    const b = { title: '세운상가 가동', callNumber: '540.시장-2612-01', className: '시장', memo: '3층 보행교', dossier: { abstract: ['1968년 준공 주상복합'], details: ['셔터'], location: '서울 종로구' } };
    expect(matchFolder(b, '540.시장')).toBe(true);
    expect(matchFolder(b, '셔터 종로구')).toBe(true);
    expect(matchFolder(b, '셔터 부산')).toBe(false);
    expect(matchFolder(b, '  ')).toBe(true);
  });
});
