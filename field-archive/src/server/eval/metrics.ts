/** 점수 계산 — 태그 정확도, 사진 속 글자 일치율, 시간, 합격 기준 */
import { normalizeKey, type Vocabulary } from '../vocab/vocabulary';

/** 정답 태그를 표준 태그로 (적어 둔 말이 동의어여도 맞게 비교) */
export function canonicalTags(tags: string[], vocab: Vocabulary): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const t of tags) {
    const c = vocab.canonical(t) ?? t.trim();
    const k = normalizeKey(c);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(c);
  }
  return out;
}

export interface TagCount {
  /** 맞힌 태그 수 */
  hit: number;
  /** AI 가 붙인 태그 수 */
  predicted: number;
  /** 정답 태그 수 */
  expected: number;
}

/** 한 장의 태그 맞히기: AI 태그(표준+보조) vs 정답 태그 */
export function countTags(predicted: string[], expected: string[], vocab: Vocabulary): TagCount {
  const p = canonicalTags(predicted, vocab);
  const e = new Set(canonicalTags(expected, vocab).map(normalizeKey));
  const hit = p.filter((t) => e.has(normalizeKey(t))).length;
  return { hit, predicted: p.length, expected: e.size };
}

/** 두 글 사이의 편집 거리 (글자 단위) */
export function editDistance(a: string[], b: string[]): number {
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  let cur = new Array<number>(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    [prev, cur] = [cur, prev];
  }
  return prev[b.length]!;
}

const MAX_OCR_CHARS = 3000;
/** 띄어쓰기·줄바꿈 차이는 무시하고 글자만 비교 */
const ocrChars = (s: string) => [...s.normalize('NFC').toLowerCase().replace(/\s+/g, '')].slice(0, MAX_OCR_CHARS);

/** 사진 속 글자 일치율 0~1 (1 = 완전히 같음). 1 - (편집 거리 / 정답 글자 수) */
export function ocrSimilarity(predicted: string, expected: string): number | null {
  const e = ocrChars(expected);
  if (e.length === 0) return null;
  const p = ocrChars(predicted);
  return Math.max(0, 1 - editDistance(p, e) / e.length);
}

export interface Criteria {
  /** 건축 사진 평균 시간 상한 (초) */
  maxAvgSecArch: number;
  /** 전시 사진 평균 시간 상한 (초) — 읽을 글자가 많아 더 길게 */
  maxAvgSecText: number;
  minDomainAcc: number;
  minTagPrecision: number;
  minOcr: number;
}

export const DEFAULT_CRITERIA: Criteria = { maxAvgSecArch: 10, maxAvgSecText: 30, minDomainAcc: 0.9, minTagPrecision: 0.7, minOcr: 0.8 };

export interface ComboSummary {
  photos: number;
  succeeded: number;
  failed: number;
  parseErrors: number;
  /** 다시 물어서 성공한 횟수 */
  retried: number;
  avgSec: number | null;
  /** 분야별 평균 시간 (지시문을 고른 분야 기준) */
  avgSecArch: number | null;
  avgSecText: number | null;
  maxSec: number | null;
  /** 실패 종류별 수: { timeout: 2, repetition: 1 } */
  failures: Record<string, number>;
  warmupSec: number | null;
  /** 분야 정답률 (정답지에 분야가 적힌 사진만) */
  domainAcc: number | null;
  domainN: number;
  /** 붙인 태그 중 맞은 비율 */
  tagPrecision: number | null;
  /** 정답 태그 중 찾아낸 비율 */
  tagRecall: number | null;
  tagN: number;
  /** 사진 속 글자 일치율 평균 (정답지에 글자가 적힌 사진만) */
  ocr: number | null;
  ocrN: number;
}

export interface RunForSummary {
  ok: boolean;
  errorCode?: string;
  wallMs: number;
  attempts: number;
  /** 지시문을 고른 분야 (속도 기준을 나누는 데 씀) */
  photoDomain?: string;
  domain?: string;
  tags?: string[];
  ocrText?: string;
  expected?: { domain: string | null; tags: string[]; ocr: string } | null;
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export function summarize(runs: RunForSummary[], vocab: Vocabulary, warmupMs: number | null): ComboSummary {
  const ok = runs.filter((r) => r.ok);
  const secs = ok.map((r) => r.wallMs / 1000);
  const withDomain = ok.filter((r) => r.expected?.domain);
  const withTags = ok.filter((r) => (r.expected?.tags.length ?? 0) > 0);
  const counts = withTags.map((r) => countTags(r.tags ?? [], r.expected!.tags, vocab));
  const sum = (k: keyof TagCount) => counts.reduce((a, c) => a + c[k], 0);
  const ocrScores = ok.map((r) => (r.expected?.ocr ? ocrSimilarity(r.ocrText ?? '', r.expected.ocr) : null)).filter((x): x is number => x !== null);
  const failures: Record<string, number> = {};
  for (const r of runs) if (!r.ok) failures[r.errorCode ?? 'provider_error'] = (failures[r.errorCode ?? 'provider_error'] ?? 0) + 1;
  const secsOf = (d: string) => ok.filter((r) => (r.photoDomain ?? '건축') === d).map((r) => r.wallMs / 1000);
  return {
    photos: runs.length,
    succeeded: ok.length,
    failed: runs.length - ok.length,
    failures,
    parseErrors: runs.filter((r) => r.errorCode === 'parse_error').length,
    retried: ok.filter((r) => r.attempts > 1).length,
    avgSec: mean(secs),
    avgSecArch: mean(secsOf('건축')),
    avgSecText: mean(secsOf('전시')),
    maxSec: secs.length ? Math.max(...secs) : null,
    warmupSec: warmupMs === null ? null : warmupMs / 1000,
    domainAcc: withDomain.length ? withDomain.filter((r) => r.domain === r.expected!.domain).length / withDomain.length : null,
    domainN: withDomain.length,
    tagPrecision: counts.length && sum('predicted') > 0 ? sum('hit') / sum('predicted') : counts.length ? 0 : null,
    tagRecall: counts.length && sum('expected') > 0 ? sum('hit') / sum('expected') : null,
    tagN: counts.length,
    ocr: mean(ocrScores),
    ocrN: ocrScores.length,
  };
}

export type Verdict = 'pass' | 'fail' | 'none';

/** 합격 기준 판정 (정답지가 비어 있으면 'none') */
export type VerdictKey = 'speed' | 'speedArch' | 'speedText' | 'domain' | 'tags' | 'ocr';

/** 속도: 분야별 기준을 모두 넘어야 합격. 실패한 사진이 있으면 그 시간은 평균에 들어가지 않으므로 '실패' 칸도 함께 볼 것 */
function speedVerdict(s: ComboSummary, c: Criteria): Verdict {
  const parts: Verdict[] = [];
  if (s.avgSecArch !== null) parts.push(s.avgSecArch <= c.maxAvgSecArch ? 'pass' : 'fail');
  if (s.avgSecText !== null) parts.push(s.avgSecText <= c.maxAvgSecText ? 'pass' : 'fail');
  if (parts.length === 0) return 'none';
  return parts.includes('fail') ? 'fail' : 'pass';
}

export function judge(s: ComboSummary, c: Criteria = DEFAULT_CRITERIA): Record<VerdictKey, Verdict> {
  const v = (x: number | null, ok: (n: number) => boolean): Verdict => (x === null ? 'none' : ok(x) ? 'pass' : 'fail');
  return {
    speed: speedVerdict(s, c),
    speedArch: v(s.avgSecArch, (n) => n <= c.maxAvgSecArch),
    speedText: v(s.avgSecText, (n) => n <= c.maxAvgSecText),
    domain: v(s.domainAcc, (n) => n >= c.minDomainAcc),
    tags: v(s.tagPrecision, (n) => n >= c.minTagPrecision),
    ocr: v(s.ocr, (n) => n >= c.minOcr),
  };
}
