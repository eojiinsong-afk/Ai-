import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  normalizeKey,
  SEED_PATH,
  USER_GROUP,
  validateVocabulary,
  Vocabulary,
  type VocabularyData,
  VocabularyStore,
} from '../../src/server/vocab/vocabulary';

const seed = JSON.parse(fs.readFileSync(SEED_PATH, 'utf8')) as VocabularyData;
const vocab = new Vocabulary(seed);

describe('처음 단어장(seed.json)', () => {
  it('명세의 단어 수와 같다 (건축 53, 전시 37)', () => {
    expect(vocab.tagsOf('건축')).toHaveLength(53);
    expect(vocab.tagsOf('전시')).toHaveLength(37);
  });

  it('동의어 8묶음 24단어가 들어 있다', () => {
    expect(Object.keys(seed.synonyms)).toHaveLength(8);
    expect(Object.values(seed.synonyms).flat()).toHaveLength(24);
  });

  it('내용에 실수가 없다 (중복·충돌 없음)', () => {
    expect(validateVocabulary(seed)).toEqual([]);
  });
});

describe('같은 말 하나로 모으기', () => {
  it.each([
    ['콘크리트', '노출콘크리트'],
    ['콘크리트벽', '노출콘크리트'],
    ['시멘트', '노출콘크리트'],
    ['벽돌벽', '적벽돌'],
    ['붉은벽돌', '적벽돌'],
    ['나무', '목재'],
    ['우드', '목재'],
    ['원목', '목재'],
    ['철골', '스틸'],
    ['철재', '스틸'],
    ['강철', '스틸'],
    ['모형', '건축모형'],
    ['축소모형', '건축모형'],
    ['매스모형', '건축모형'],
    ['도면', '건축도면'],
    ['평면도', '건축도면'],
    ['단면도', '건축도면'],
    ['입면도', '건축도면'],
    ['설명글', '전시서문·월텍스트'],
    ['월텍스트', '전시서문·월텍스트'],
    ['벽면텍스트', '전시서문·월텍스트'],
    ['라벨', '작품캡션'],
    ['명패', '작품캡션'],
    ['캡션', '작품캡션'],
  ])('%s → %s', (input, expected) => {
    expect(vocab.canonical(input)).toBe(expected);
  });

  it('명세의 동의어 24개 모두 바뀐다', () => {
    for (const [standard, syns] of Object.entries(seed.synonyms)) {
      for (const s of syns) expect(vocab.canonical(s)).toBe(standard);
    }
  });

  it('띄어쓰기·가운뎃점 차이를 무시한다', () => {
    expect(vocab.canonical('영상 미디어')).toBe('영상·미디어');
    expect(vocab.canonical('영상미디어')).toBe('영상·미디어');
    expect(vocab.canonical('노출 콘크리트')).toBe('노출콘크리트');
    expect(vocab.canonical('  #콘크리트 벽 ')).toBe('노출콘크리트');
    expect(vocab.canonical('전시서문 / 월텍스트')).toBe('전시서문·월텍스트');
  });

  it('벽돌과 적벽돌은 서로 다른 표준 단어로 유지된다', () => {
    expect(vocab.canonical('벽돌')).toBe('벽돌');
    expect(vocab.canonical('적벽돌')).toBe('적벽돌');
  });

  it('단어장에 없는 단어는 null', () => {
    expect(vocab.canonical('우주선')).toBeNull();
    expect(vocab.canonical('   ')).toBeNull();
  });

  it('비교 열쇠는 유니코드 조합형/완성형 차이도 무시한다', () => {
    const decomposed = '목재'.normalize('NFD');
    expect(normalizeKey(decomposed)).toBe(normalizeKey('목재'));
    expect(vocab.canonical(decomposed)).toBe('목재');
  });
});

describe('AI 답 정리하기 (splitTags)', () => {
  it('단어장 단어는 표준, 없는 단어는 보조로 나눈다', () => {
    const r = vocab.splitTags(['콘크리트', '자연광', '브루탈리즘'], []);
    expect(r.standard).toEqual(['노출콘크리트', '자연광']);
    expect(r.extra).toEqual(['브루탈리즘']);
  });

  it('보조 칸에 들어온 단어라도 단어장에 있으면 표준으로 옮긴다', () => {
    const r = vocab.splitTags(['계단실'], ['나무', '곡선']);
    expect(r.standard).toEqual(['계단실', '목재']);
    expect(r.extra).toEqual(['곡선']);
  });

  it('겹친 단어는 하나만 남기고 순서를 지킨다', () => {
    const r = vocab.splitTags(['콘크리트', '노출콘크리트', '시멘트', '천창'], ['곡선', '곡 선']);
    expect(r.standard).toEqual(['노출콘크리트', '천창']);
    expect(r.extra).toEqual(['곡선']);
  });

  it('표준 최대 7개, 보조 최대 2개', () => {
    const r = vocab.splitTags(
      ['파사드', '외관', '출입구', '로비', '아트리움', '중정', '마당', '회랑', '복도'],
      ['가', '나', '다'],
    );
    expect(r.standard).toHaveLength(7);
    expect(r.standard[6]).toBe('마당');
    expect(r.extra).toEqual(['가', '나']);
  });

  it('표준 태그가 3개 미만이어도 억지로 채우지 않는다', () => {
    const r = vocab.splitTags(['자연광'], []);
    expect(r.standard).toEqual(['자연광']);
    expect(r.extra).toEqual([]);
  });

  it('빈 값·공백·문자열이 아닌 값은 버린다', () => {
    const r = vocab.splitTags(['', '  ', 123 as unknown as string, '#유리'], [null as unknown as string]);
    expect(r.standard).toEqual(['유리']);
    expect(r.extra).toEqual([]);
  });

  it('다른 분야 단어도 고를 수 있다 (건축 사진 속 건축도면)', () => {
    expect(vocab.splitTags(['도면', '로비']).standard).toEqual(['건축도면', '로비']);
  });
});

describe('분야별 목록', () => {
  it('해당 분야를 먼저, 다른 분야를 뒤에 준다', () => {
    const p = vocab.tagsForPrompt('전시');
    expect(p.primary[0]).toBe('회화');
    expect(p.secondary[0]).toBe('파사드');
    expect(vocab.domainOfTag('작품캡션')).toBe('전시');
    expect(vocab.domainOfTag('처마')).toBe('건축');
  });
});

describe('단어장 점검 (validateVocabulary)', () => {
  it('두 묶음에 같은 단어가 있으면 알려 준다', () => {
    const bad = structuredClone(seed);
    bad.domains['전시']['주제·맥락']!.push('목 재');
    expect(validateVocabulary(bad).join()).toContain("'목 재' 가 두 곳에 있습니다");
  });

  it('동의어가 표준 단어와 같으면 알려 준다', () => {
    const bad = structuredClone(seed);
    bad.synonyms['적벽돌']!.push('벽돌');
    expect(validateVocabulary(bad).join()).toContain("동의어 '벽돌' 가 표준 단어와 같습니다");
  });

  it('동의어의 기준 단어가 단어장에 없으면 알려 준다', () => {
    const bad = structuredClone(seed);
    bad.synonyms['없는단어'] = ['아무말'];
    expect(validateVocabulary(bad).join()).toContain("기준 단어 '없는단어'");
  });

  it('한 동의어가 두 표준 단어에 걸려 있으면 알려 준다', () => {
    const bad = structuredClone(seed);
    bad.synonyms['목재']!.push('철골');
    expect(validateVocabulary(bad).join()).toContain("동의어 '철골' 가 '목재' 와 '스틸' 양쪽에 있습니다");
  });
});

describe('data/vocabulary.json 저장소', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fa-vocab-'));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('파일이 없으면 처음 단어장으로 만든다', () => {
    const store = new VocabularyStore(dir);
    expect(fs.existsSync(store.file)).toBe(true);
    expect(JSON.parse(fs.readFileSync(store.file, 'utf8'))).toEqual(seed);
  });

  it('이미 있는 파일은 덮어쓰지 않는다', () => {
    const custom = structuredClone(seed);
    custom.domains['건축'][USER_GROUP] = ['쪽마루'];
    fs.writeFileSync(path.join(dir, 'vocabulary.json'), JSON.stringify(custom));
    const store = new VocabularyStore(dir);
    expect(store.vocabulary.canonical('쪽마루')).toBe('쪽마루');
  });

  it('새 단어를 추가하면 바로 쓰이고, 다시 불러와도 남아 있다', () => {
    const store = new VocabularyStore(dir);
    expect(store.addWord(' 쪽마루 ', '건축')).toEqual({ status: 'added', tag: '쪽마루', domain: '건축', group: '사용자 추가' });
    expect(store.vocabulary.splitTags(['쪽마루']).standard).toEqual(['쪽마루']);

    const reloaded = new VocabularyStore(dir);
    expect(reloaded.vocabulary.canonical('쪽마루')).toBe('쪽마루');
    expect(reloaded.vocabulary.data.domains['건축'][USER_GROUP]).toEqual(['쪽마루']);
    expect(reloaded.vocabulary.domainOfTag('쪽마루')).toBe('건축');
  });

  it('이미 있는 단어(동의어 포함)는 추가하지 않고 표준 단어를 알려 준다', () => {
    const store = new VocabularyStore(dir);
    const before = fs.readFileSync(store.file, 'utf8');
    expect(store.addWord('나무', '전시')).toEqual({ status: 'exists', tag: '목재', domain: '건축' });
    expect(store.addWord('자연 광', '건축')).toEqual({ status: 'exists', tag: '자연광', domain: '건축' });
    expect(fs.readFileSync(store.file, 'utf8')).toBe(before);
  });

  it('빈 단어·너무 긴 단어는 거절한다', () => {
    const store = new VocabularyStore(dir);
    expect(() => store.addWord('   ', '건축')).toThrow('비어 있습니다');
    expect(() => store.addWord('가'.repeat(31), '건축')).toThrow('30자 이하');
  });

  it('저장 후 임시 파일이 남지 않는다', () => {
    const store = new VocabularyStore(dir);
    store.addWord('쪽마루', '건축');
    expect(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('손상된 파일은 무엇이 문제인지 알려 준다', () => {
    fs.writeFileSync(path.join(dir, 'vocabulary.json'), '{ 깨진 내용');
    expect(() => new VocabularyStore(dir)).toThrow('어휘 사전 파일을 읽을 수 없습니다');
  });
});
