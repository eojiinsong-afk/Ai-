/**
 * 어휘 사전 — AI 가 고른 태그를 표준 단어로 모으고 정리한다.
 *
 *  - 표준 단어(standard): 단어장에 있는 단어. 검색·필터의 기준.
 *  - 동의어(synonyms): 표준 단어로 자동으로 바뀌는 다른 표현.
 *  - 보조 태그(extra): 단어장에 없지만 뚜렷한 키워드.
 *
 * 비교할 때는 띄어쓰기·가운뎃점·대소문자 차이를 무시한다.
 *   예) "영상 미디어", "영상미디어" → "영상·미디어"
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DOMAINS = ['건축', '전시'] as const;
export type Domain = (typeof DOMAINS)[number];

/** 화면에서 추가한 단어가 들어가는 묶음 이름 */
export const USER_GROUP = '사용자 추가';

export const MAX_STANDARD_TAGS = 7;
export const MAX_EXTRA_TAGS = 2;
export const MAX_WORD_LENGTH = 30;

export interface VocabularyData {
  version: number;
  /** 분야 → 묶음 → 표준 단어 목록 */
  domains: Record<Domain, Record<string, string[]>>;
  /** 표준 단어 → 동의어 목록 */
  synonyms: Record<string, string[]>;
}

export const SEED_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'seed.json');
export const VOCAB_FILENAME = 'vocabulary.json';

/** 비교용 열쇠: 유니코드 정리 → 소문자 → 공백·가운뎃점·마침표·하이픈·밑줄·#·슬래시 제거 */
export function normalizeKey(word: string): string {
  return word
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\s·・•‧∙.\-_#/]+/gu, '');
}

/** 화면에 보여 줄 형태로 다듬기: 앞뒤 공백·# 제거, 연속 공백 하나로 */
export function cleanWord(word: string): string {
  return word.normalize('NFC').replace(/^[\s#]+|\s+$/gu, '').replace(/\s+/gu, ' ');
}

export interface TagSplit {
  standard: string[];
  extra: string[];
}

/** 단어장 하나를 감싸 빠르게 찾을 수 있게 만든 것 */
export class Vocabulary {
  /** 비교용 열쇠 → 표준 단어 */
  private readonly index = new Map<string, string>();
  /** 표준 단어 → 분야 */
  private readonly domainOf = new Map<string, Domain>();

  constructor(public readonly data: VocabularyData) {
    for (const domain of DOMAINS) {
      for (const words of Object.values(data.domains[domain] ?? {})) {
        for (const w of words) {
          this.index.set(normalizeKey(w), w);
          this.domainOf.set(w, domain);
        }
      }
    }
    for (const [standard, syns] of Object.entries(data.synonyms ?? {})) {
      for (const s of syns) {
        const key = normalizeKey(s);
        // 표준 단어와 겹치는 동의어는 무시 (표준 단어가 우선)
        if (!this.index.has(key)) this.index.set(key, standard);
      }
    }
  }

  /** 어떤 표현이든 표준 단어로 바꾼다. 단어장에 없으면 null. */
  canonical(word: string): string | null {
    const key = normalizeKey(word);
    if (!key) return null;
    return this.index.get(key) ?? null;
  }

  isStandard(word: string): boolean {
    return this.domainOf.has(word);
  }

  domainOfTag(tag: string): Domain | null {
    return this.domainOf.get(tag) ?? null;
  }

  /** 분야의 모든 표준 단어 (묶음 순서대로) */
  tagsOf(domain: Domain): string[] {
    return Object.values(this.data.domains[domain] ?? {}).flat();
  }

  /** 모든 표준 단어 */
  allTags(): string[] {
    return DOMAINS.flatMap((d) => this.tagsOf(d));
  }

  /**
   * AI 에게 보여 줄 단어 목록: 해당 분야 단어를 먼저, 다른 분야 단어를 뒤에.
   * 다른 분야 단어도 고를 수 있다 (예: 전시장의 건축도면).
   */
  tagsForPrompt(domain: Domain): { primary: string[]; secondary: string[] } {
    const other = DOMAINS.find((d) => d !== domain)!;
    return { primary: this.tagsOf(domain), secondary: this.tagsOf(other) };
  }

  /**
   * AI 가 돌려준 태그를 정리한다.
   *  - 단어장에 있으면(동의어 포함) 표준 태그로, 없으면 보조 태그로.
   *  - AI 가 보조 태그로 낸 단어라도 단어장에 있으면 표준 태그로 옮긴다.
   *  - 중복 제거, 순서 유지, 표준 최대 7개·보조 최대 2개.
   *  - 표준 태그가 3개 미만이어도 억지로 채우지 않는다.
   */
  splitTags(standardCandidates: readonly string[], extraCandidates: readonly string[] = []): TagSplit {
    const standard: string[] = [];
    const extra: string[] = [];
    const seenExtra = new Set<string>();

    for (const raw of [...standardCandidates, ...extraCandidates]) {
      if (typeof raw !== 'string') continue;
      const word = cleanWord(raw);
      if (!word) continue;
      const canon = this.canonical(word);
      if (canon) {
        if (!standard.includes(canon)) standard.push(canon);
      } else {
        const key = normalizeKey(word);
        if (!key || seenExtra.has(key) || word.length > MAX_WORD_LENGTH) continue;
        seenExtra.add(key);
        extra.push(word);
      }
    }
    return { standard: standard.slice(0, MAX_STANDARD_TAGS), extra: extra.slice(0, MAX_EXTRA_TAGS) };
  }
}

export type AddWordResult =
  | { status: 'added'; tag: string; domain: Domain; group: string }
  | { status: 'exists'; tag: string; domain: Domain | null };

/** 단어장 내용 점검. 문제를 한국어 문장 목록으로 돌려준다 (없으면 빈 목록). */
export function validateVocabulary(data: VocabularyData): string[] {
  const problems: string[] = [];
  const where = new Map<string, string>(); // 열쇠 → 처음 나온 위치

  for (const domain of DOMAINS) {
    const groups = data.domains?.[domain];
    if (!groups || typeof groups !== 'object') {
      problems.push(`'${domain}' 분야가 없습니다`);
      continue;
    }
    for (const [group, words] of Object.entries(groups)) {
      if (!Array.isArray(words)) {
        problems.push(`${domain} > ${group} 이 목록 형태가 아닙니다`);
        continue;
      }
      for (const w of words) {
        const key = normalizeKey(w);
        if (!key) {
          problems.push(`${domain} > ${group} 에 빈 단어가 있습니다`);
          continue;
        }
        const prev = where.get(key);
        if (prev) problems.push(`'${w}' 가 두 곳에 있습니다 (${prev}, ${domain} > ${group})`);
        else where.set(key, `${domain} > ${group}`);
      }
    }
  }

  const synonymSeen = new Map<string, string>();
  for (const [standard, syns] of Object.entries(data.synonyms ?? {})) {
    if (!where.has(normalizeKey(standard))) {
      problems.push(`동의어의 기준 단어 '${standard}' 가 단어장에 없습니다`);
    }
    for (const s of syns) {
      const key = normalizeKey(s);
      if (where.has(key)) problems.push(`동의어 '${s}' 가 표준 단어와 같습니다 (${where.get(key)})`);
      const prev = synonymSeen.get(key);
      if (prev && prev !== standard) problems.push(`동의어 '${s}' 가 '${prev}' 와 '${standard}' 양쪽에 있습니다`);
      synonymSeen.set(key, standard);
    }
  }
  return problems;
}

/** 파일이 중간에 깨지지 않도록: 임시 파일에 다 쓴 뒤 한 번에 바꿔치기 */
function writeJsonAtomic(file: string, data: unknown): void {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
}

function readJson(file: string): VocabularyData {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as VocabularyData;
  } catch (err) {
    throw new Error(`어휘 사전 파일을 읽을 수 없습니다 (${file}): ${(err as Error).message}`);
  }
}

/** data/vocabulary.json 을 읽고 쓰는 창구 */
export class VocabularyStore {
  readonly file: string;
  private current: Vocabulary;

  /** dataDir 의 vocabulary.json 을 불러온다. 없으면 seed.json 을 복사해 만든다. */
  constructor(dataDir: string, seedPath = SEED_PATH) {
    this.file = path.join(dataDir, VOCAB_FILENAME);
    if (!fs.existsSync(this.file)) {
      fs.mkdirSync(dataDir, { recursive: true });
      writeJsonAtomic(this.file, readJson(seedPath));
    }
    const data = readJson(this.file);
    const problems = validateVocabulary(data);
    if (problems.length > 0) {
      throw new Error(`어휘 사전에 문제가 있습니다 (${this.file}):\n${problems.map((p) => `  • ${p}`).join('\n')}`);
    }
    this.current = new Vocabulary(data);
  }

  get vocabulary(): Vocabulary {
    return this.current;
  }

  /** 파일이 바뀌었을 때 (시연 되돌리기) 다시 읽는다. 문제가 있으면 지금 단어장을 그대로 쓴다. */
  reload(): void {
    const data = readJson(this.file);
    const problems = validateVocabulary(data);
    if (problems.length > 0) throw new Error(`어휘 사전에 문제가 있습니다 (${this.file}): ${problems[0]}`);
    this.current = new Vocabulary(data);
  }

  /**
   * 화면에서 입력한 새 단어를 단어장에 넣는다.
   * 이미 있는 단어(동의어 포함)면 그 표준 단어를 알려 주고 아무것도 바꾸지 않는다.
   */
  addWord(rawWord: string, domain: Domain, group: string = USER_GROUP): AddWordResult {
    if (!DOMAINS.includes(domain)) throw new Error(`분야는 건축 또는 전시만 가능합니다 (현재: ${domain})`);
    const word = cleanWord(rawWord);
    if (!normalizeKey(word)) throw new Error('추가할 단어가 비어 있습니다');
    if (word.length > MAX_WORD_LENGTH) throw new Error(`단어는 ${MAX_WORD_LENGTH}자 이하로 입력해 주세요`);

    const existing = this.current.canonical(word);
    if (existing) return { status: 'exists', tag: existing, domain: this.current.domainOfTag(existing) };

    const next: VocabularyData = structuredClone(this.current.data);
    const groups = next.domains[domain];
    // 이미 있는 묶음만 고를 수 있다 (없는 이름이면 '사용자 추가')
    const target = group in groups ? group : USER_GROUP;
    groups[target] = [...(groups[target] ?? []), word];
    writeJsonAtomic(this.file, next);
    this.current = new Vocabulary(next);
    return { status: 'added', tag: word, domain, group: target };
  }
}
