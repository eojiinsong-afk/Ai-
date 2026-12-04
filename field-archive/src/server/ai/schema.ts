/**
 * AI 답 양식.
 *  - Ollama 에 보내는 양식(JSON Schema): AI 가 이 칸에 맞춰서만 답하게 한다.
 *  - 받은 답 검사: 칸이 조금 빠져도 받아 주고, 아예 깨진 답만 오류로 본다.
 *
 * 칸 순서도 의미가 있다: AI 는 앞 칸부터 채우므로, 사진 속 글자를 먼저 읽고
 * 그 내용을 바탕으로 제목·태그·설명을 쓰게 한다.
 */
import { z } from 'zod';
import { DOMAINS, MAX_EXTRA_TAGS, MAX_STANDARD_TAGS } from '../vocab/vocabulary';

export interface RawAnalysis {
  domain: string;
  ocr_text: string;
  title: string;
  standard_tags: string[];
  extra_tags: string[];
  description: string;
}

/**
 * Ollama 에 보낼 양식.
 * allowedTags 를 주면 표준 태그를 그 목록 안에서만 고를 수 있다 (단어장 밖 단어·오타 원천 차단).
 */
export function buildResponseSchema(allowedTags: string[] | null): Record<string, unknown> {
  const tagItem = allowedTags && allowedTags.length > 0 ? { type: 'string', enum: allowedTags } : { type: 'string' };
  return {
    type: 'object',
    properties: {
      domain: { type: 'string', enum: [...DOMAINS] },
      ocr_text: { type: 'string' },
      title: { type: 'string' },
      standard_tags: { type: 'array', items: tagItem, maxItems: MAX_STANDARD_TAGS },
      extra_tags: { type: 'array', items: { type: 'string' }, maxItems: MAX_EXTRA_TAGS },
      description: { type: 'string' },
    },
    required: ['domain', 'ocr_text', 'title', 'standard_tags', 'extra_tags', 'description'],
  };
}

const str = z.preprocess((v) => (v === null || v === undefined ? '' : typeof v === 'number' ? String(v) : v), z.string());
const strList = z.preprocess(
  (v) => (v === null || v === undefined ? [] : typeof v === 'string' ? v.split(/[,，、]/) : v),
  z.array(z.unknown()).transform((a) => a.filter((x): x is string => typeof x === 'string')),
);

const rawSchema = z.object({
  domain: str,
  ocr_text: str,
  title: str,
  standard_tags: strList,
  extra_tags: strList,
  description: str,
});

/** AI 가 준 글자를 답 양식으로 읽는다. 읽을 수 없으면 이유를 담아 null 이 아닌 오류 문장을 돌려준다. */
export function parseRawAnalysis(text: string): { ok: true; value: RawAnalysis } | { ok: false; reason: string } {
  let body = text.trim();
  // 혹시 ```json … ``` 로 감싸 오면 벗긴다
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(body);
  if (fence) body = fence[1]!;
  if (!body) return { ok: false, reason: '빈 답이 왔습니다' };
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return { ok: false, reason: `JSON 이 아닌 답이 왔습니다: ${body.slice(0, 80)}` };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, reason: '답이 객체 형태가 아닙니다' };
  const r = rawSchema.safeParse(data);
  if (!r.success) return { ok: false, reason: `답의 칸 형식이 맞지 않습니다 (${r.error.issues[0]?.path.join('.')})` };
  return { ok: true, value: r.data };
}
