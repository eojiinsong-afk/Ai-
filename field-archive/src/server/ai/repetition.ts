/**
 * 말 반복 감지기 — AI 가 쓰는 글을 실시간으로 지켜보다가 같은 말을 되풀이하면 알려 준다.
 *
 * 작은 AI 모델은 가끔 "말 반복 고리"에 빠져 같은 문장·단어·빈칸을 끝없이 쓴다.
 * 그대로 두면 시간 초과(120초)까지 기다리게 되므로, 몇 초 안에 끊기 위해 쓴다.
 *
 * 세 가지를 본다.
 *  1. 연달아 반복: 끝부분이 같은 덩어리의 반복인지 (20자 이상 덩어리는 3번, 짧은 덩어리는 더 많이)
 *  2. 같은 문장 반복: 같은 칸 안에서 20자 이상의 같은 문장이 3번 나오는지 (사이에 다른 글이 있어도)
 *  3. 빈칸 반복: 띄어쓰기·줄바꿈만 계속 쓰는지
 */

export interface RepetitionHit {
  kind: 'loop' | 'sentence' | 'whitespace';
  /** 되풀이된 말 (앞부분만) */
  sample: string;
}

export interface RepetitionOptions {
  /** "문장"으로 볼 최소 글자 수 (띄어쓰기·문장부호 제외) */
  minSentence?: number;
  /** 몇 번 나오면 반복으로 볼지 */
  repeats?: number;
  /** 연달아 반복을 찾을 덩어리의 최대 길이 */
  maxPeriod?: number;
  /** 빈칸만 이만큼 이어지면 반복 */
  whitespaceRun?: number;
  /** AI 의 JSON 답이면 칸(제목·설명 등)이 바뀔 때 문장 세기를 새로 시작 */
  fieldAware?: boolean;
}

const FIELD_KEYS = new Set(['domain', 'ocr_text', 'title', 'standard_tags', 'extra_tags', 'description', 'setting', 'program', 'materials', 'elements', 'shot_type', 'medium', 'themes']);
const SENTENCE_END = new Set(['.', '!', '?', '。', '\n', '"']);
const LETTER = /\p{L}/u;
const normalize = (s: string) => s.normalize('NFC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
/** JSON 글 속 \n 같은 표시는 글자로 치지 않는다 */
const stripEscapes = (s: string) => s.replace(/\\(?:u[0-9a-fA-F]{4}|.)/g, ' ');
const shorten = (s: string, n = 40) => {
  const t = stripEscapes(s).replace(/\s+/g, ' ').replace(/^[\s"',\[\]]+|[\s"',\[\]]+$/g, '').trim();
  return [...t].length > n ? `${[...t].slice(0, n).join('')}…` : t;
};

export class RepetitionDetector {
  private text = '';
  private sentence = '';
  private escaped = false;
  private loopCheckedAt = 0;
  private counts = new Map<string, number>();
  private readonly o: Required<RepetitionOptions>;

  constructor(opts: RepetitionOptions = {}) {
    this.o = { minSentence: 20, repeats: 3, maxPeriod: 400, whitespaceRun: 200, fieldAware: false, ...opts };
  }

  /** 새로 받은 글 조각을 넣는다. 반복이면 그 내용을 돌려준다. */
  push(chunk: string): RepetitionHit | null {
    if (!chunk) return null;
    this.text += chunk;
    const hit = this.checkSentences(chunk) ?? this.checkWhitespace();
    if (hit) return hit;
    // 연달아 반복 검사는 글이 8글자 이상 늘 때마다 (조금 늦게 잡아도 충분)
    if (this.text.length - this.loopCheckedAt < 8) return null;
    this.loopCheckedAt = this.text.length;
    return this.checkLoop();
  }

  private checkSentences(chunk: string): RepetitionHit | null {
    for (const c of chunk) {
      if (this.escaped) {
        this.escaped = false;
        if (c === 'n' || c === 'r' || c === 't') {
          const hit = this.endSentence();
          if (hit) return hit;
        } else this.sentence += c;
        continue;
      }
      if (c === '\\') {
        this.escaped = true;
        continue;
      }
      if (SENTENCE_END.has(c)) {
        const hit = this.endSentence();
        if (hit) return hit;
        continue;
      }
      this.sentence += c;
    }
    return null;
  }

  private endSentence(): RepetitionHit | null {
    const raw = this.sentence;
    this.sentence = '';
    if (this.o.fieldAware && FIELD_KEYS.has(raw.trim())) {
      // 새 칸이 시작됨: 제목이 사진 속 글자를 인용하는 것은 반복이 아니다
      this.counts.clear();
      return null;
    }
    const key = normalize(raw);
    if ([...key].length < this.o.minSentence) return null;
    const n = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, n);
    return n >= this.o.repeats ? { kind: 'sentence', sample: shorten(raw) } : null;
  }

  private checkWhitespace(): RepetitionHit | null {
    const tail = this.text.slice(-(this.o.whitespaceRun * 2 + 10));
    const m = /(?:\s|\\[nrt])+$/.exec(tail);
    if (m && m[0].replace(/\\[nrt]/g, ' ').length >= this.o.whitespaceRun) return { kind: 'whitespace', sample: '(빈칸·줄바꿈만 계속)' };
    return null;
  }

  /** 덩어리 길이 p 에 따라 필요한 연달아 반복 횟수 */
  private repeatsFor(p: number): number {
    if (p >= this.o.minSentence) return this.o.repeats;
    if (p >= 4) return Math.max(this.o.repeats, Math.ceil(60 / p));
    return Math.ceil(200 / p);
  }

  private checkLoop(): RepetitionHit | null {
    const t = this.text;
    const len = t.length;
    const last = t.charCodeAt(len - 1);
    for (let p = 1; p <= this.o.maxPeriod; p++) {
      const reps = this.repeatsFor(p);
      if (p * reps > len) {
        if (p >= this.o.minSentence) break; // 더 긴 덩어리는 글이 아직 모자람
        continue;
      }
      if (t.charCodeAt(len - 1 - p) !== last) continue;
      const unit = t.slice(len - p);
      let ok = true;
      for (let k = 1; k < reps && ok; k++) {
        if (t.slice(len - (k + 1) * p, len - k * p) !== unit) ok = false;
      }
      if (!ok) continue;
      // 반복이 시작된 자리부터 덩어리를 자른다 (중간부터 잘리지 않게)
      let start = len - reps * p;
      const floor = Math.max(0, start - 2000);
      while (start > floor && t[start - 1] === t[start - 1 + p]) start--;
      const aligned = t.slice(start, start + p);
      if (LETTER.test(stripEscapes(aligned))) return { kind: 'loop', sample: shorten(aligned) };
      // 글자 없는 반복(---- 같은 줄): 더 긴 덩어리도 같은 줄의 일부이므로 그만 본다
      return null;
    }
    return null;
  }
}

export const REPETITION_LABEL: Record<RepetitionHit['kind'], string> = {
  loop: '같은 말을 연달아',
  sentence: '같은 문장을 여러 번',
  whitespace: '빈칸만 계속',
};
