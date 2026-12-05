/** AI 답 정리 — 어휘 사전으로 태그 정리, 제목·설명·사진 속 글자 다듬기 */
import type { AnalysisResult } from '../db/repo/photos';
import type { Domain, Vocabulary } from '../vocab/vocabulary';
import type { RawAnalysis } from './schema';
import { assembleTags } from './slots';

export const MAX_TITLE = 40;
export const MAX_DESCRIPTION = 300;
export const MAX_OCR = 6000;

/** "없음" 같은 빈 답을 빈칸으로 */
const EMPTY_WORDS = /^(없음|없습니다|해당\s*없음|텍스트\s*없음|글자\s*없음|읽을\s*수\s*있는\s*텍스트(가|는)?\s*없(음|습니다)\.?|n\/?a|none|null|-|—)$/i;

/** 지시문의 설명 단어를 그대로 옮겨 쓴 제목 (예: "작가명, 작품명 (연도)") → 빈칸 */
const PROMPT_ECHO = /작가명|작품명|전시\s*제목|명사구|공간·부위|매체와\s*재료|\(연도\)/;

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
const stripQuotes = (s: string) => s.replace(/^["'“”‘’「『]+|["'“”‘’」』]+$/g, '').trim();

export function cleanTitle(s: string): string {
  let t = oneLine(s);
  // 따옴표와 끝 마침표가 섞여 있어도 모두 벗긴다: 「제목」. / "제목."
  for (let prev = ''; prev !== t; ) {
    prev = t;
    t = stripQuotes(t).replace(/[.。]+$/, '').trim();
  }
  if (EMPTY_WORDS.test(t) || PROMPT_ECHO.test(t)) return '';
  return [...t].length > MAX_TITLE ? `${[...t].slice(0, MAX_TITLE - 1).join('')}…` : t;
}

/** 설명: 한 줄로, 너무 길면 문장 끝에서 자른다 */
export function cleanDescription(s: string): string {
  const t = oneLine(s);
  if (EMPTY_WORDS.test(t)) return '';
  if ([...t].length <= MAX_DESCRIPTION) return t;
  const cut = [...t].slice(0, MAX_DESCRIPTION).join('');
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('다.'), cut.lastIndexOf('。'));
  return end > MAX_DESCRIPTION / 2 ? cut.slice(0, end + (cut[end] === '다' ? 2 : 1)).trim() : `${cut.trimEnd()}…`;
}

/** 사진 속 글자: 줄바꿈은 살리고, 줄 끝 공백·빈 줄 연속만 정리 */
export function cleanOcr(s: string): string {
  const t = s
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (EMPTY_WORDS.test(t)) return '';
  return t.length > MAX_OCR ? t.slice(0, MAX_OCR) : t;
}

/** @param bookDomain 책의 분야 — 어떤 칸으로 답했는지, 분야를 알 수 없을 때의 기본값 */
export function postprocess(raw: RawAnalysis, vocab: Vocabulary, bookDomain: Domain): AnalysisResult {
  const { standard, extra, domain } = assembleTags({ ...raw, domain: raw.domain.trim() }, vocab, bookDomain);
  return {
    domain: domain ?? bookDomain,
    title: cleanTitle(raw.title),
    tags: standard,
    extraTags: extra,
    description: cleanDescription(raw.description),
    ocrText: cleanOcr(raw.ocr_text),
  };
}
