/**
 * AI 답 양식.
 *  - Ollama 에 보내는 양식(JSON Schema): AI 가 이 칸에 맞춰서만 답하게 한다.
 *  - 받은 답 검사: 칸이 조금 빠져도 받아 주고, 아예 깨진 답만 오류로 본다.
 *
 * 칸 순서도 의미가 있다: AI 는 앞 칸부터 채우므로, 사진 속 글자를 먼저 읽고
 * 그 내용을 바탕으로 제목·태그·설명을 쓰게 한다.
 */
import { z } from 'zod';
import type { Domain, Vocabulary } from '../vocab/vocabulary';
import { SETTINGS, SHOT_TYPES, SLOT_MAX, type SlotAnswer, slotWords } from './slots';

/** AI 답: 칸 나눠 답하기(slots.ts) + 글 칸들. 예전 양식의 칸(standard_tags 등)도 받아 준다 */
export interface RawAnalysis extends SlotAnswer {
  ocr_text: string;
  title: string;
  description: string;
}

/** 칸별 글자 수 상한 — AI 가 한 칸에서 끝없이 쓰지 않게 양식에 적어 보낸다 */
export interface FieldLimits {
  ocr: number;
  title: number;
  description: number;
  /** 공간 이름 칸 */
  program: number;
}

/** 분야별 칸 글자 수 상한. short 는 말 반복으로 끊긴 뒤 다시 시도할 때 */
export function fieldLimitsFor(domain: Domain, short = false): FieldLimits {
  const ocr = domain === '전시' ? (short ? 600 : 1500) : short ? 100 : 300;
  return { ocr, title: 60, description: short ? 200 : 400, program: 20 };
}

/**
 * Ollama 에 보낼 양식 (분야별로 칸이 다르다).
 * restrict 이면 객관식 칸은 그 기준의 단어장 단어 안에서만 고른다 (오타·엉뚱한 단어 차단).
 * 칸 순서도 의미가 있다: 건축은 실내외 → 용도 → 재료 → 요소를 먼저 정하고 제목을 쓰고,
 * 전시는 촬영 대상을 정한 뒤 사진 속 글자를 읽고 그 내용으로 태그·제목을 쓴다.
 */
export function buildSlotSchema(domain: Domain, vocab: Vocabulary, restrict: boolean, limits?: FieldLimits, seed?: number): Record<string, unknown> {
  const len = (n: number | undefined) => (limits && n ? { maxLength: n } : {});
  const list = (words: string[]) => ({
    type: 'array',
    items: restrict && words.length ? { type: 'string', enum: words } : { type: 'string', maxLength: 30 },
    maxItems: SLOT_MAX,
  });
  const text = {
    ocr_text: { type: 'string', ...len(limits?.ocr) },
    title: { type: 'string', ...len(limits?.title) },
    description: { type: 'string', ...len(limits?.description) },
  };
  const properties: Record<string, unknown> =
    domain === '전시'
      ? {
          shot_type: { type: 'string', enum: [...SHOT_TYPES] },
          ocr_text: text.ocr_text,
          medium: list(slotWords(vocab, 'medium', seed)),
          themes: list(slotWords(vocab, 'themes', seed)),
          title: text.title,
          description: text.description,
        }
      : {
          setting: { type: 'string', enum: [...SETTINGS] },
          program: { type: 'string', ...len(limits?.program) },
          // 근거를 먼저 쓰고 재료를 고르게 한다 (근거가 비면 코드가 재료를 뺀다)
          material_evidence: { type: 'string', maxLength: 80 },
          materials: list(slotWords(vocab, 'materials', seed)),
          elements: list(slotWords(vocab, 'elements', seed)),
          ocr_text: text.ocr_text,
          title: text.title,
          description: text.description,
        };
  return { type: 'object', properties, required: Object.keys(properties) };
}

const str = z.preprocess((v) => (v === null || v === undefined ? '' : typeof v === 'number' ? String(v) : v), z.string());
const strList = z.preprocess(
  (v) => (v === null || v === undefined ? [] : typeof v === 'string' ? v.split(/[,，、]/) : v),
  z.array(z.unknown()).transform((a) => a.filter((x): x is string => typeof x === 'string')),
);

const rawSchema = z.object({
  setting: str,
  program: str,
  material_evidence: z.preprocess((v) => (v === null || v === undefined ? undefined : typeof v === 'number' ? String(v) : v), z.string().optional()),
  materials: strList,
  elements: strList,
  shot_type: str,
  medium: strList,
  themes: strList,
  standard_tags: strList,
  extra_tags: strList,
  domain: str,
  ocr_text: str,
  title: str,
  description: str,
});

/** 태그를 만들 칸이 하나라도 채워졌는지 */
export const hasTagSlots = (v: RawAnalysis) =>
  v.program.trim() !== '' || [v.materials, v.elements, v.medium, v.themes, v.standard_tags].some((l) => l.length > 0) || v.shot_type.trim() !== '';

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

/**
 * 중간에 끊긴 JSON 을 닫아 준다. 답 길이 상한에 닿아 설명 칸 중간에서 끊겨도
 * 앞 칸(사진 속 글자·제목·태그)은 살릴 수 있다. 닫을 수 없으면 null.
 */
export function closeTruncatedJson(text: string): string | null {
  let body = text.trim().replace(/^```(?:json)?\s*/i, '');
  if (!body.startsWith('{')) return null;
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (const c of body) {
    if (inString) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === '{' || c === '[') stack.push(c === '{' ? '}' : ']');
    else if (c === '}' || c === ']') stack.pop();
  }
  if (inString) {
    if (escaped) body = body.slice(0, -1); // 반쯤 쓴 \ 는 버린다
    body += '"';
  }
  const closers = stack.reverse().join('');
  const base = body.replace(/\s+$/, '');
  const candidates = [base + closers, `${base}""${closers}`, `${base}:""${closers}`, base.replace(/,\s*$/, '') + closers];
  for (const c of candidates) {
    try {
      JSON.parse(c);
      return c;
    } catch {
      /* 다음 방법 */
    }
  }
  return null;
}

/** 끊긴 답에서 쓸 만한 부분을 살린다 (제목이나 태그가 있어야 쓸 만하다고 본다) */
export function salvageTruncated(text: string): RawAnalysis | null {
  const closed = closeTruncatedJson(text);
  if (!closed) return null;
  const parsed = parseRawAnalysis(closed);
  if (!parsed.ok) return null;
  const v = parsed.value;
  return v.title.trim() || hasTagSlots(v) ? v : null;
}
