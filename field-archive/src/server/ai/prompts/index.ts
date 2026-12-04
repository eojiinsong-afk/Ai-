import type { Domain, Vocabulary } from '../../vocab/vocabulary';
import { architectureSystemPrompt } from './architecture';
import { exhibitionSystemPrompt } from './exhibition';

export const USER_PROMPT = '이 사진을 위 규칙대로 분석해 정해진 JSON 형식으로만 답하세요.';

/** 책 분야에 따라 지시문을 고른다 */
export function buildPrompt(domain: Domain, vocab: Vocabulary): { system: string; user: string } {
  return {
    system: domain === '전시' ? exhibitionSystemPrompt(vocab) : architectureSystemPrompt(vocab),
    user: USER_PROMPT,
  };
}
