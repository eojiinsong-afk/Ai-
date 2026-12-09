import { describe, expect, it } from 'vitest';
import { retryDelayMs, stripJsonFence } from '../../src/server/ai/gemini';
import { buildDossierPrompt, issueCallNumber, normalizeClassName, parseDossier, yymmOf } from '../../src/server/archivist/catalog';
import { LEDGER_HEADERS, ledgerCsv } from '../../src/server/export/ledger';
import type { Book } from '../../src/server/db/repo/books';
import { ficheRows } from '../../src/server/export/pdf';

describe('분류명', () => {
  it('한글 2~8글자로 다듬는다', () => {
    expect(normalizeClassName('540.시장')).toBe('시장');
    expect(normalizeClassName('근대 산업 시설 건축')).toBe('근대산업시설');
    expect(normalizeClassName('A')).toBe('기타');
  });
  it('비슷한 기존 분류는 그대로 다시 쓴다', () => {
    expect(normalizeClassName('시장', ['시장', '현대'])).toBe('시장');
    expect(normalizeClassName('시장건축', ['시장'])).toBe('시장');
    expect(normalizeClassName('공장', ['시장', '현대'])).toBe('공장');
  });
});

describe('청구기호', () => {
  it('540.[분류]-[YYMM]-[일련번호], 같은 분류·연월 안에서 늘어난다', () => {
    expect(yymmOf('2026.12')).toBe('2612');
    expect(yymmOf(null, new Date(2027, 0, 5))).toBe('2701');
    expect(issueCallNumber('시장', '2612', [])).toBe('540.시장-2612-01');
    expect(issueCallNumber('시장', '2612', ['540.시장-2612-01', '540.시장-2612-03', '540.현대-2612-07', null])).toBe('540.시장-2612-04');
    expect(issueCallNumber('현대', '2611', ['540.현대-2612-07'])).toBe('540.현대-2611-01');
  });
});

describe('통합 분석 지시문·답', () => {
  const prompt = buildDossierPrompt({
    title: '세운상가',
    visitYm: '2026.12',
    region: '서울 종로구',
    gps: null,
    memo: '1층 셔터 개조, 특이한 난간',
    hasAudio: false,
    plates: [{ index: 1, filename: 'a.jpg', title: '난간', tags: ['계단'] }],
    classes: ['시장'],
    corrections: [{ bookTitle: '광장시장', before: '철제 난간', after: '주물 난간 #난간' }],
  });
  it('기존 분류·메모·교정 예시(Few-Shot)가 들어간다', () => {
    expect(prompt.user).toContain('540.시장');
    expect(prompt.user).toContain('1층 셔터 개조');
    expect(prompt.user).toContain('"철제 난간" → "주물 난간 #난간"');
    expect(prompt.user).toContain('transcript 는 ""');
    expect(prompt.system).toContain('추측하지 말고');
  });
  it('답 읽기: 범위 밖 도판 번호·중복은 버리고, 초록은 3줄까지', () => {
    const a = parseDossier(
      '```json\n' +
        JSON.stringify({ className: '시장', title: '세운상가', location: '', structure: 'RC', circulation: '', alteration: '셔터 개조', details: ['난간', '난간', '셔터'], abstract: ['a', 'b', 'c', 'd'], transcript: '', plates: [{ index: 1, caption: '주물 난간', details: ['난간'] }, { index: 1, caption: 'x', details: [] }, { index: 9, caption: 'y', details: [] }] }) +
        '\n```',
      2,
    );
    expect(a.details).toEqual(['난간', '셔터']);
    expect(a.abstract).toHaveLength(3);
    expect(a.plates).toEqual([{ index: 1, caption: '주물 난간', details: ['난간'] }]);
    expect(a.location).toBe('');
  });
});

describe('Gemini 429 대기', () => {
  it('RetryInfo → Retry-After → 지수 대기 순서', () => {
    expect(retryDelayMs({ error: { details: [{ '@type': 'RetryInfo', retryDelay: '37s' }] } }, null, 0)).toBe(37_500);
    expect(retryDelayMs(null, '5', 0)).toBe(5000);
    expect(retryDelayMs(null, null, 1)).toBe(8000);
    expect(retryDelayMs(null, null, 9)).toBe(60_000);
  });
  it('```json 감싸기 벗기기', () => expect(stripJsonFence('```json\n{"a":1}\n```')).toBe('{"a":1}'));
});

describe('기록대장 CSV', () => {
  const book = {
    id: 'b',
    title: '세운상가',
    callNumber: '540.시장-2612-01',
    className: '시장',
    createdAt: '2026-12-08T01:00:00.000Z',
    locationAddress: { region: '서울 종로구' },
    dossier: { title: '세운상가', location: '', structure: 'RC, "철골"', circulation: '', alteration: '', details: ['난간', '셔터'], abstract: ['줄1', '줄2', '줄3'], transcript: '', model: 'm', analyzedAt: '' },
  } as unknown as Book;
  it('BOM · 머리줄 · 따옴표·줄바꿈 처리', () => {
    const csv = ledgerCsv([book]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain(LEDGER_HEADERS.join(','));
    expect(csv).toContain('540.시장-2612-01,2026-12-08,540.시장,세운상가,서울 종로구,"RC, ""철골"""');
    expect(csv).toContain('"줄1\n줄2\n줄3"');
    expect(csv.endsWith('\r\n')).toBe(true);
  });
});

describe('PDF 서지 카드 표', () => {
  it('분석 결과를 채우고, 빈 칸은 짐작 없이 미기재', () => {
    const book = { title: '세운상가', visitYm: '2026-12', locationAddress: null, dossier: { location: '', structure: 'RC 라멘', circulation: '', alteration: '셔터 증설', details: ['난간', '셔터'], abstract: [] } } as unknown as Book;
    const rows = Object.fromEntries(ficheRows(book));
    expect(rows['구조·물성']).toBe('RC 라멘');
    expect(rows['공간·동선']).toBe('미기재');
    expect(rows['채집 디테일']).toBe('난간 · 셔터');
    expect(rows['소재지']).toBe('미기재');
  });
});
