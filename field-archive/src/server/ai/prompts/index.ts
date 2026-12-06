import type { Domain, Vocabulary } from '../../vocab/vocabulary';
import { architectureSystemPrompt } from './architecture';
import { exhibitionSystemPrompt } from './exhibition';

export const USER_PROMPT = '이 사진을 위 규칙대로 분석해 정해진 JSON 형식으로만 답하세요.';

export interface PromptOptions {
  /** 사진 속 글자를 몇 자까지 옮길지 */
  ocrMax?: number;
  /** 말 반복으로 끊긴 뒤 다시 시도: 더 짧게 */
  short?: boolean;
  /** 단어 목록을 사진마다 다른 자리에서 시작하게 (맨 앞 단어 쏠림 막기) */
  seed?: number;
}

/** 길이·반복 규칙 — 작은 모델이 같은 말을 끝없이 쓰지 않게 */
export function lengthRules(o: PromptOptions): string {
  const lines = ['', '[길이 규칙]'];
  if (o.ocrMax) lines.push(`- ocr_text 는 최대 ${o.ocrMax}자까지만 옮기고, 넘치면 앞부분만 적는다.`);
  lines.push('- 같은 문장이나 단어를 되풀이해서 쓰지 않는다. 한 번 쓴 내용은 다시 쓰지 않는다.');
  if (o.short) lines.push('- 이번에는 모든 칸을 아주 짧게 쓴다. 사진 속 글자는 첫 몇 줄만, 설명은 한 문장만.');
  return lines.join('\n');
}

/** 책 분야에 따라 지시문을 고른다 */
export function buildPrompt(domain: Domain, vocab: Vocabulary, opts: PromptOptions = {}): { system: string; user: string } {
  const base = domain === '전시' ? exhibitionSystemPrompt(vocab, opts.seed) : architectureSystemPrompt(vocab, opts.seed);
  return {
    system: opts.ocrMax || opts.short ? `${base}\n${lengthRules(opts)}` : base,
    user: USER_PROMPT,
  };
}
