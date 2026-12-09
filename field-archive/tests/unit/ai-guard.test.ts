/**
 * 시간 초과 방지 장치 시험: 말 반복 감지기, 답 길이 상한, 끊긴 답 살리기, 재시도, 실패 단서 남기기
 */
import fs from 'node:fs';
import sharp from 'sharp';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { analyzePhoto, SHORT_RETRY_TEMPERATURE } from '../../src/server/ai/analyze';
import { AnalysisError } from '../../src/server/ai/errors';
import type { VisionProvider, VisionRequest, VisionResponse } from '../../src/server/ai/provider';
import { RepetitionDetector } from '../../src/server/ai/repetition';
import { closeTruncatedJson, fieldLimitsFor, salvageTruncated } from '../../src/server/ai/schema';
import { SEED_PATH, Vocabulary, type VocabularyData } from '../../src/server/vocab/vocabulary';

const vocab = new Vocabulary(JSON.parse(fs.readFileSync(SEED_PATH, 'utf8')) as VocabularyData);

/** 글을 조금씩(4글자씩) 넣어 본다 — 실제 AI 처럼 */
function feed(text: string, det = new RepetitionDetector({ fieldAware: true }), size = 4) {
  for (let i = 0; i < text.length; i += size) {
    const hit = det.push(text.slice(i, i + size));
    if (hit) return { hit, at: i + size };
  }
  return null;
}

const EXHIBITION_TEXT = `{"domain":"전시","ocr_text":"공간의 기억 — 김수근 탄생 100주년\\n이번 전시는 건축가 김수근이 남긴 도면과 모형, 사진을 통해 한국 현대건축의 출발점을 다시 살펴본다.\\n1960년대 그는 전통 건축의 비례와 재료를 현대적 언어로 옮기려 했다.\\n공간 사옥은 벽돌과 유리, 콘크리트가 만나는 방식으로 그 고민을 보여 준다.\\nThe exhibition revisits the drawings, models and photographs left by architect Kim Swoo-geun.\\nIn the 1960s he tried to translate the proportion and materials of traditional architecture into a modern language.","title":"김수근 탄생 100주년 전시 서문","standard_tags":["전시서문","국영문병기","텍스트패널"],"extra_tags":[],"description":"김수근의 작업을 소개하는 전시 서문 패널이다."}`;

describe('말 반복 감지기', () => {
  it('정상적인 긴 전시 서문(한글·영문)은 끊지 않는다', () => {
    expect(feed(EXHIBITION_TEXT)).toBeNull();
    expect(feed(EXHIBITION_TEXT, new RepetitionDetector({ fieldAware: true }), 1)).toBeNull();
  });

  it('같은 문장을 연달아 3번 쓰면 끊는다', () => {
    const r = feed(`{"domain":"건축","ocr_text":"${'노출콘크리트 벽에 빛이 스며든다. '.repeat(10)}`);
    expect(r).not.toBeNull();
    expect(r!.hit.kind).toMatch(/loop|sentence/);
    expect(r!.hit.sample).toContain('노출콘크리트');
    // 3번째가 끝나기 전후에 바로 끊는다 (10번 다 쓰기 전에)
    expect(r!.at).toBeLessThan(150);
  });

  it('사이에 다른 글이 있어도 같은 문장이 3번이면 끊는다', () => {
    const s = '천창에서 내려온 빛이 계단실의 노출콘크리트 벽을 따라 번진다';
    const r = feed(`{"ocr_text":"","description":"${s}. 첫째. ${s}. 둘째 내용. ${s}. 셋째"}`);
    expect(r?.hit.kind).toBe('sentence');
  });

  it('같은 문장 2번까지는 괜찮다 (실제로 OCR 문단이 두 번 나온 경우)', () => {
    const p = '이번 전시는 건축가의 도면과 모형을 통해 한국 현대건축을 살펴본다';
    expect(feed(`{"ocr_text":"${p}.\\n${p}.","title":"x"}`)).toBeNull();
  });

  it('제목·설명이 사진 속 글자를 인용하는 것은 반복이 아니다 (칸이 바뀌면 새로 셈)', () => {
    const cap = '김수근 공간 사옥 모형 1971 아크릴 목재 종이';
    expect(feed(`{"ocr_text":"${cap}","title":"${cap}","standard_tags":[],"description":"${cap}."}`)).toBeNull();
  });

  it('같은 태그를 끝없이 쓰면 끊는다', () => {
    const r = feed(`{"standard_tags":[${'"노출콘크리트",'.repeat(30)}`);
    expect(r?.hit.sample).toContain('노출콘크리트');
  });

  it('빈칸·줄바꿈만 계속 쓰면 끊는다', () => {
    expect(feed(`{"domain":"건축",${' \n'.repeat(150)}`)?.hit.kind).toBe('whitespace');
    expect(feed(`{"ocr_text":"${'\\n'.repeat(250)}`)?.hit.kind).toBe('whitespace');
  });

  it('글자 없는 줄(----)이나 짧은 숫자 반복은 끊지 않는다', () => {
    expect(feed(`{"ocr_text":"${'-'.repeat(150)}\\n1 2 3 4 5 6 7 8 9 10","title":"표"}`)).toBeNull();
  });
});

describe('끊긴 답 살리기', () => {
  it('설명 칸 중간에서 끊겨도 앞 칸은 살린다', () => {
    const cut = '{"domain":"건축","ocr_text":"","title":"벽돌 파사드","standard_tags":["적벽돌","파사드"],"extra_tags":[],"description":"붉은 벽돌이 리듬감 있게 쌓여';
    expect(JSON.parse(closeTruncatedJson(cut)!)).toMatchObject({ title: '벽돌 파사드', description: '붉은 벽돌이 리듬감 있게 쌓여' });
    expect(salvageTruncated(cut)).toMatchObject({ standard_tags: ['적벽돌', '파사드'] });
  });

  it('여러 모양의 끊김을 닫는다', () => {
    expect(JSON.parse(closeTruncatedJson('{"title":"a","standard_tags":["적벽돌","파사')!)).toEqual({ title: 'a', standard_tags: ['적벽돌', '파사'] });
    expect(JSON.parse(closeTruncatedJson('{"title":"a",')!)).toEqual({ title: 'a' });
    expect(JSON.parse(closeTruncatedJson('{"title":"a","desc')!)).toEqual({ title: 'a', desc: '' });
    expect(JSON.parse(closeTruncatedJson('{"title":"a","description":')!)).toEqual({ title: 'a', description: '' });
    expect(JSON.parse(closeTruncatedJson('{"title":"줄\\')!)).toEqual({ title: '줄' });
    expect(closeTruncatedJson('그냥 글')).toBeNull();
  });

  it('사진 속 글자 칸에서 끊겨 제목·태그가 없으면 살리지 않는다', () => {
    expect(salvageTruncated('{"domain":"전시","ocr_text":"아주 긴 글이 이어지다가')).toBeNull();
  });
});

describe('칸별 글자 수 상한', () => {
  it('분야별, 짧게 다시 시도할 때는 더 짧게', () => {
    expect(fieldLimitsFor('건축')).toEqual({ ocr: 300, title: 60, description: 400, program: 20 });
    expect(fieldLimitsFor('전시').ocr).toBe(1500);
    expect(fieldLimitsFor('전시', true).ocr).toBe(600);
    expect(fieldLimitsFor('건축', true)).toMatchObject({ ocr: 100, description: 200 });
  });
});

describe('최종 기본 설정', () => {
  it('Gemini 기본 모델 · 상한 512/1536 · 반복 감지 · 사진 긴 변 1280px', async () => {
    const { parseConfig } = await import('../../src/server/config');
    const { analyzeOptionsFrom } = await import('../../src/server/ai');
    const c = parseConfig({}, '/proj');
    expect(c.gemini).toMatchObject({ apiKey: '', model: 'gemini-3.5-flash-lite', maxPx: 1280 });
    expect(c.ai).toMatchObject({ temperature: 0.2, timeoutMs: 180_000, numPredict: { 건축: 512, 전시: 1536 }, repetitionGuard: true, repeatPenalty: null });
    expect(analyzeOptionsFrom(c)).toMatchObject({ analyzeMaxPx: 1280, analyzeMaxPxText: 1280, repetitionGuard: true, fieldLimits: true });
    // 예전 Ollama 설정 줄이 .env 에 남아 있어도 무시한다 (오류 없이 켜진다)
    expect(() => parseConfig({ OLLAMA_MODEL: 'qwen3-vl:2b', OLLAMA_NUM_CTX: 'abc', AI_PROVIDER: 'ollama' }, '/proj')).not.toThrow();
  });
});

// ── 가짜 연결 (메모리 안에서 답을 정해 준다) ──
type Reply = (req: VisionRequest, n: number) => VisionResponse | Promise<VisionResponse>;
let reply: Reply;
let chats: VisionRequest[];
const fake: VisionProvider = {
  name: 'fake',
  model: 'fake-model',
  async analyze(req) {
    chats.push(req);
    return reply(req, chats.length);
  },
  async status() {
    return { state: 'ready', message: 'ok', model: 'fake-model', version: null, loaded: true, loadedUntil: null };
  },
  async warmup() {
    return 0;
  },
};
const answer = (text: string, doneReason = 'stop'): VisionResponse => ({ text, stats: { totalMs: 10, loadMs: 0, promptTokens: 1, outputTokens: 1, doneReason } });
beforeEach(() => {
  chats = [];
});

const good = { domain: '건축', ocr_text: '', title: '노출콘크리트 계단실', standard_tags: ['노출콘크리트', '계단실'], extra_tags: [], description: '빛이 번진다.' };

let photo: Buffer;
beforeAll(async () => {
  photo = await sharp({ create: { width: 1600, height: 1200, channels: 3, background: '#888' } }).webp().toBuffer();
});
const opts = { analyzeMaxPx: 1024, analyzeMaxPxText: 1280, numPredict: { 건축: 512, 전시: 1536 } };

describe('다시 시도·끊긴 답 살리기 (가짜 연결)', () => {
  it('보내는 설정: 답 길이 상한(분야별)·칸별 글자 수 상한', async () => {
    reply = () => answer(JSON.stringify(good));
    await analyzePhoto(fake, vocab, photo, '전시', opts);
    expect(chats[0]!.settings).toMatchObject({ numPredict: 1536 });
    expect((chats[0]!.schema as any).properties.ocr_text.maxLength).toBe(1500);
    expect(chats[0]!.system).toContain('ocr_text 는 최대 1500자');
  });

  it('말 반복으로 끊기면 짧게 한 번 다시 시도해 성공', async () => {
    reply = (_r, n) => {
      if (n === 1) throw new AnalysisError('repetition', '같은 말을 연달아 써서 1.0초에 끊었습니다', { partial: '"노출콘크리트","노출콘크리트"' });
      return answer(JSON.stringify(good));
    };
    const retries: string[] = [];
    const out = await analyzePhoto(fake, vocab, photo, '건축', { ...opts, onRetry: (r) => retries.push(r) });
    expect(out).toMatchObject({ attempts: 2, retryReason: 'repetition' });
    expect(retries).toEqual(['repetition']);
    expect(chats[1]!.settings?.temperature).toBe(SHORT_RETRY_TEMPERATURE);
    expect((chats[1]!.schema as any).properties.ocr_text.maxLength).toBe(100);
    expect(chats[1]!.system).toContain('아주 짧게');
  });

  it('다시 시도해도 반복이면 "말 반복" 실패, 끊기기 직전 글을 남긴다', async () => {
    reply = () => {
      throw new AnalysisError('repetition', '같은 말을 연달아 써서 1.0초에 끊었습니다: "노출콘크리트…"', { partial: '"노출콘크리트","노출콘크리트"' });
    };
    const err = (await analyzePhoto(fake, vocab, photo, '건축', opts).catch((e) => e)) as AnalysisError;
    expect(err.code).toBe('repetition');
    expect(err.stored).toMatch(/^말 반복: .*\(다시 시도해도 반복\)$/);
    expect(err.partial).toContain('"노출콘크리트","노출콘크리트"');
    expect(chats).toHaveLength(2);
  });

  it('답 길이 상한에서 끊김: 설명 칸이면 앞부분을 살려 쓴다', async () => {
    reply = () => answer(JSON.stringify(good).slice(0, -8), 'length');
    const out = await analyzePhoto(fake, vocab, photo, '건축', opts);
    expect(out).toMatchObject({ attempts: 1, truncated: true });
    expect(out.result.tags).toEqual(['노출콘크리트', '계단실']);
  });

  it('답 길이 상한에서 끊김: 사진 속 글자 칸이면 짧게 다시, 그래도 안 되면 "길이 초과"', async () => {
    reply = () => answer(`{"domain":"전시","ocr_text":"${Array.from({ length: 60 }, (_, i) => `${i + 1}번째 줄의 서로 다른 전시 글`).join(' ')}`, 'length');
    const err = (await analyzePhoto(fake, vocab, photo, '전시', opts).catch((e) => e)) as AnalysisError;
    expect(err.code).toBe('too_long');
    expect(err.stored).toContain('길이 초과: 답 길이 상한(1536토큰)까지');
    expect(err.partial).toContain('60번째 줄');
    expect(chats).toHaveLength(2);
    expect((chats[1]!.schema as any).properties.ocr_text.maxLength).toBe(600);
  });
});
