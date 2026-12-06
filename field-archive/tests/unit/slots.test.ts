/** 칸 나눠 답하기 → 코드가 태그 조립·모순 걸러 내기 */
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { postprocess } from '../../src/server/ai/postprocess';
import { parseRawAnalysis, type RawAnalysis, salvageTruncated } from '../../src/server/ai/schema';
import { assembleTags, INDOOR_ONLY, OUTDOOR_ONLY, rotateWords, type SlotAnswer, slotWords } from '../../src/server/ai/slots';
import { SEED_PATH, Vocabulary, type VocabularyData } from '../../src/server/vocab/vocabulary';

const seed = JSON.parse(fs.readFileSync(SEED_PATH, 'utf8')) as VocabularyData;
const vocab = new Vocabulary(seed);
const blank: SlotAnswer = { setting: '', program: '', materials: [], elements: [], shot_type: '', medium: [], themes: [], standard_tags: [], extra_tags: [], domain: '' };
const arch = (p: Partial<SlotAnswer>) => assembleTags({ ...blank, ...p }, vocab, '건축');
const exh = (p: Partial<SlotAnswer>) => assembleTags({ ...blank, ...p }, vocab, '전시');

describe('건축 사진 조립', () => {
  it('수영장: 단어장에 없는 공간은 보조 태그로, 재료·빛은 표준 태그로', () => {
    const r = arch({ setting: '실내', program: '수영장', materials: ['타일'], elements: ['천창', '자연광'] });
    expect(r).toMatchObject({ standard: ['타일', '천창', '자연광'], extra: ['수영장'], domain: '건축' });
  });

  it('실내 사진의 실외 전용 태그(파사드·외관 등)는 지운다', () => {
    const r = arch({ setting: '실내', program: '파사드', materials: ['타일'], standard_tags: ['외관', '광장'] });
    expect(r.standard).toEqual(['타일']);
    expect(r.removed).toEqual(['파사드', '외관', '광장']);
  });

  it('실외 사진의 실내 전용 태그(아트리움·천장구조 등)는 지운다', () => {
    const r = arch({ setting: '실외', program: '아트리움', materials: ['적벽돌'], elements: ['천장구조', '그림자'] });
    expect(r.standard).toEqual(['적벽돌', '그림자']);
    expect(r.removed).toEqual(['아트리움', '천장구조']);
  });

  it('반외부는 어느 쪽도 지우지 않는다', () => {
    expect(arch({ setting: '반외부', program: '회랑', elements: ['처마', '천창'] }).standard).toEqual(['회랑', '처마', '천창']);
  });

  it('칸마다 2개까지만 (공간 이름은 1개), 동의어는 표준 단어로, "없음"은 빈칸', () => {
    const r = arch({ setting: '실외', program: '없음', materials: ['콘크리트', '유리', '스틸'], elements: ['그림자', '반사', '루버'] });
    expect(r.standard).toEqual(['노출콘크리트', '유리', '그림자', '반사']);
    expect(r.extra).toEqual([]);
  });

  it('모든 칸이 비면 태그도 없다 (억지로 채우지 않음)', () => {
    expect(arch({ setting: '실내' })).toMatchObject({ standard: [], extra: [] });
  });

  it('실내·실외 전용 목록은 단어장에 실제로 있는 단어다', () => {
    for (const t of [...OUTDOOR_ONLY, ...INDOOR_ONLY]) expect(vocab.isStandard(t), t).toBe(true);
  });
});

describe('전시 사진 조립', () => {
  it('작품캡션: 캡션 태그만, 매체 칸은 쓰지 않는다 (작품 매체는 캡션 사진에 안 보임)', () => {
    const r = exh({ shot_type: '작품캡션', medium: ['건축모형'], themes: [] });
    expect(r).toMatchObject({ standard: ['작품캡션'], domain: '전시' });
  });

  it('전시서문: 서문 태그 + 주제', () => {
    expect(exh({ shot_type: '전시서문·월텍스트', themes: ['도시·지역'] }).standard).toEqual(['전시서문·월텍스트', '도시·지역']);
  });

  it('작품 사진에 붙은 캡션 태그는 모순이라 지운다', () => {
    const r = exh({ shot_type: '작품', medium: ['건축모형'], standard_tags: ['작품캡션'] });
    expect(r.standard).toEqual(['건축모형']);
    expect(r.removed).toEqual(['작품캡션']);
  });

  it('전시공간 사진은 건축 분야로', () => {
    expect(exh({ shot_type: '전시공간', themes: ['빛·그림자연출'] })).toMatchObject({ standard: ['빛·그림자연출'], domain: '건축' });
  });

  it('칸에서 고를 수 있는 단어: 캡션·서문은 매체 칸에 없다', () => {
    expect(slotWords(vocab, 'medium')).not.toContain('작품캡션');
    expect(slotWords(vocab, 'medium')).toContain('연표·타임라인');
  });
});

describe('답 읽기와 정리', () => {
  it('칸 답을 읽어 최종 결과로', () => {
    const text = JSON.stringify({ setting: '실내', program: '수영장', materials: ['타일'], elements: ['천창'], ocr_text: '', title: '천창 아래 실내 수영장', description: '천창 빛이 수면에 비친다.' });
    const p = parseRawAnalysis(text);
    expect(p.ok).toBe(true);
    const r = postprocess((p as { value: RawAnalysis }).value, vocab, '건축');
    expect(r).toMatchObject({ domain: '건축', title: '천창 아래 실내 수영장', tags: ['타일', '천창'], extraTags: ['수영장'] });
  });

  it('끊긴 답도 칸이 채워져 있으면 살린다', () => {
    expect(salvageTruncated('{"setting":"실외","program":"광장","materials":["석재"],"elements":[],"ocr_text":"","title":"","description":"넓')).toMatchObject({
      program: '광장',
      materials: ['석재'],
    });
  });

  it('단어장 묶음 이름을 바꿨거나 사용자 단어가 있어도 칸에서 고를 수 있다', () => {
    const data = structuredClone(seed);
    data.domains['건축']['사용자 추가'] = ['쪽마루'];
    expect(slotWords(new Vocabulary(data), 'materials')).toContain('쪽마루');
    const renamed = structuredClone(seed);
    renamed.domains['건축'] = { 전부: Object.values(seed.domains['건축']).flat() };
    expect(slotWords(new Vocabulary(renamed), 'materials')).toContain('파사드'); // 묶음을 못 찾으면 분야 전체
  });
});

describe('노출콘크리트 쏠림 막기 (근거 기반 태그)', () => {
  it('재료 근거가 비어 있으면 재료 태그를 붙이지 않는다 — 태그 0개도 괜찮다', () => {
    const r = arch({ setting: '실내', material_evidence: '', materials: ['노출콘크리트'] });
    expect(r.standard).toEqual([]);
    expect(r.removed).toContain('노출콘크리트');
    expect(arch({ setting: '실내', material_evidence: '모름', materials: ['목재'] }).standard).toEqual([]);
  });

  it('노출콘크리트는 거푸집·폼타이·송판 같은 근거가 있을 때만', () => {
    expect(arch({ material_evidence: '회색 벽면', materials: ['노출콘크리트', '유리'] }).standard).toEqual(['유리']);
    expect(arch({ material_evidence: '벽에 폼타이 구멍이 줄지어 보임', materials: ['노출콘크리트'] }).standard).toEqual(['노출콘크리트']);
    expect(arch({ material_evidence: '송판 무늬', materials: ['노출콘크리트'] }).standard).toEqual(['노출콘크리트']);
    // 동의어('콘크리트')로 들어와도 같은 규칙
    expect(arch({ material_evidence: '회색', materials: ['콘크리트'] }).standard).toEqual([]);
  });

  it('근거가 있으면 다른 재료는 그대로, 예전 양식(근거 칸 없음)의 답도 그대로', () => {
    expect(arch({ material_evidence: '벽돌 줄눈', materials: ['적벽돌'] }).standard).toEqual(['적벽돌']);
    expect(arch({ materials: ['노출콘크리트'] }).standard).toEqual(['노출콘크리트']);
  });

  it('단어 목록은 사진마다 다른 자리에서 시작한다 (같은 사진은 같은 순서)', () => {
    const words = slotWords(vocab, 'materials');
    expect(words[0]).toBe('노출콘크리트');
    expect(slotWords(vocab, 'materials', 3)[0]).toBe(words[3]);
    expect(slotWords(vocab, 'materials', 3)).toEqual(slotWords(vocab, 'materials', 3));
    expect([...slotWords(vocab, 'materials', 7)].sort()).toEqual([...words].sort());
    expect(rotateWords(['a', 'b', 'c'], 0)).toEqual(['a', 'b', 'c']);
    expect(rotateWords(['a', 'b', 'c'], 4)).toEqual(['b', 'c', 'a']);
    const firsts = new Set(Array.from({ length: 60 }, (_, i) => slotWords(vocab, 'materials', i * 7919 + 1)[0]));
    expect(firsts.size).toBeGreaterThan(5);
  });

  it('받은 답: 근거 칸이 없으면 undefined (예전 양식), 있으면 글자로', () => {
    const base = { setting: '실내', program: '', materials: ['목재'], elements: [], ocr_text: '', title: 't', description: '' };
    const old = parseRawAnalysis(JSON.stringify(base));
    expect(old.ok && old.value.material_evidence).toBeUndefined();
    const now = parseRawAnalysis(JSON.stringify({ ...base, material_evidence: '나뭇결' }));
    expect(now.ok && now.value.material_evidence).toBe('나뭇결');
    expect(postprocess({ ...(now.ok ? now.value : ({} as RawAnalysis)), material_evidence: '' }, vocab, '건축').tags).toEqual([]);
  });
});
