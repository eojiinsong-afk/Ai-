/**
 * 시간 초과 방지 장치 시험: 말 반복 감지기, 답 길이 상한, 끊긴 답 살리기, 재시도, 실패 단서 남기기
 */
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { analyzePhoto, SHORT_RETRY_TEMPERATURE } from '../../src/server/ai/analyze';
import { AnalysisError } from '../../src/server/ai/errors';
import { describeTimeout, OllamaProvider, type OllamaOptions } from '../../src/server/ai/ollama';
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
    expect(fieldLimitsFor('건축')).toEqual({ ocr: 300, title: 60, description: 400, extraTag: 30 });
    expect(fieldLimitsFor('전시').ocr).toBe(1500);
    expect(fieldLimitsFor('전시', true).ocr).toBe(600);
    expect(fieldLimitsFor('건축', true)).toMatchObject({ ocr: 100, description: 200 });
  });
});

describe('최종 기본 설정 (맥북 에어 --tune ④번)', () => {
  it('기억 8192 · 상한 512/1536 · 반복 감지 · 반복 억제 1.1 · 건축 1024px', async () => {
    const { parseConfig } = await import('../../src/server/config');
    const { analyzeOptionsFrom } = await import('../../src/server/ai');
    const c = parseConfig({}, '/proj');
    expect(c.ai).toMatchObject({ model: 'qwen3-vl:2b-instruct', numCtx: 8192, numPredict: { 건축: 512, 전시: 1536 }, repetitionGuard: true, repeatPenalty: 1.1 });
    expect(analyzeOptionsFrom(c)).toMatchObject({ analyzeMaxPx: 1024, analyzeMaxPxText: 1280, repeatPenalty: 1.1, repetitionGuard: true, fieldLimits: true });
    expect(parseConfig({ OLLAMA_REPEAT_PENALTY: '0' }, '/proj').ai.repeatPenalty).toBeNull();
  });
});

describe('시간 초과 원인 나누기', () => {
  const t = { started: 0, timeoutMs: 120_000 };
  it('첫 글자도 없음 / 아주 느림 / 생각 글만 / 쓰는 중', () => {
    const none = describeTimeout({ content: '', thinking: '', tokens: 0, firstTokenAt: null }, { ...t, now: 120_000 });
    expect(none.code).toBe('timeout');
    expect(none.detail).toContain('사진을 읽는 단계에서 멈춤');

    const slow = describeTimeout({ content: '{"domain":"건축"', thinking: '', tokens: 200, firstTokenAt: 20_000 }, { ...t, now: 120_000 });
    expect(slow.code).toBe('slow');
    expect(slow.detail).toContain('초당 2.0토큰');
    expect(slow.partial).toBe('{"domain":"건축"');

    const think = describeTimeout({ content: '', thinking: '음… 사진을 보면 '.repeat(100), tokens: 3000, firstTokenAt: 1000 }, { ...t, now: 120_000 });
    expect(think.detail).toContain('생각 글만');
    expect(think.thinking.length).toBeGreaterThan(100);

    const writing = describeTimeout({ content: 'x'.repeat(4000), thinking: '', tokens: 3000, firstTokenAt: 1000 }, { ...t, now: 120_000 });
    expect(writing.code).toBe('timeout');
    expect(writing.detail).toContain('4000자 쓰는 중');
  });
});

// ── 가짜 Ollama (조금씩 보내는 방식) ──
type Handler = (path: string, body: Record<string, any> | null, res: http.ServerResponse) => unknown;
let server: http.Server;
let baseUrl: string;
let handler: Handler;
let chats: Array<Record<string, any>>;
let closedEarly: number;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : null;
      if (req.url === '/api/chat') chats.push(body);
      res.on('close', () => {
        if (!res.writableEnded) closedEarly++;
      });
      handler(req.url!, body, res);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  chats = [];
  closedEarly = 0;
});

const provider = (o: Partial<OllamaOptions> = {}) =>
  new OllamaProvider({ host: baseUrl, model: 'qwen3-vl:2b-instruct', keepAlive: '30m', numCtx: 8192, temperature: 0.2, think: false, timeoutMs: 5000, ...o });

const ndjson = (res: http.ServerResponse) => {
  res.writeHead(200, { 'content-type': 'application/x-ndjson' });
  return (obj: unknown) => !res.destroyed && res.write(`${JSON.stringify(obj)}\n`);
};

/** 답을 몇 글자씩 나눠 보낸다 */
function streamAnswer(res: http.ServerResponse, text: string, final: Record<string, unknown> = {}) {
  const send = ndjson(res);
  for (let i = 0; i < text.length; i += 5) send({ message: { role: 'assistant', content: text.slice(i, i + 5) }, done: false });
  send({ message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop', total_duration: 2e9, load_duration: 1e7, prompt_eval_count: 700, prompt_eval_duration: 8e8, eval_count: 120, eval_duration: 1.2e9, ...final });
  res.end();
}

/** 같은 말을 끝없이 쓰는 AI */
function streamForever(res: http.ServerResponse, prefix: string, unit: string) {
  const send = ndjson(res);
  send({ message: { role: 'assistant', content: prefix }, done: false });
  const timer = setInterval(() => {
    if (res.destroyed) return clearInterval(timer);
    send({ message: { role: 'assistant', content: unit }, done: false });
  }, 5);
  res.on('close', () => clearInterval(timer));
}

const good = { domain: '건축', ocr_text: '', title: '노출콘크리트 계단실', standard_tags: ['노출콘크리트', '계단실'], extra_tags: [], description: '빛이 번진다.' };
const showWith = (caps: string[]) => (path: string, res: http.ServerResponse) => {
  if (path === '/api/show') {
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ capabilities: caps }));
    return true;
  }
  return false;
};

let photo: Buffer;
beforeAll(async () => {
  photo = await sharp({ create: { width: 1600, height: 1200, channels: 3, background: '#888' } }).webp().toBuffer();
});
const opts = { analyzeMaxPx: 1024, analyzeMaxPxText: 1280, numPredict: { 건축: 512, 전시: 1536 } };

describe('Ollama 연결 — 조금씩 받기', () => {
  it('조금씩 받은 답을 이어 붙이고, 걸린 시간을 나눠 기록한다', async () => {
    handler = (path, _b, res) => showWith(['completion', 'vision'])(path, res) || streamAnswer(res, JSON.stringify(good));
    const seen: string[] = [];
    const out = await analyzePhoto(provider(), vocab, photo, '건축', { ...opts, onText: (c) => seen.push(c) });
    expect(out.result.title).toBe('노출콘크리트 계단실');
    expect(seen.join('')).toBe(JSON.stringify(good));
    expect(out.stats).toMatchObject({ totalMs: 2000, promptMs: 800, evalMs: 1200, outputTokens: 120, tokensPerSec: 100, doneReason: 'stop' });
  });

  it('instruct 모델(생각 기능 없음)에는 생각 신호를 보내지 않는다', async () => {
    handler = (path, _b, res) => showWith(['completion', 'vision'])(path, res) || streamAnswer(res, JSON.stringify(good));
    await analyzePhoto(provider(), vocab, photo, '건축', opts);
    expect('think' in chats[0]!).toBe(false);
    handler = (path, _b, res) => showWith(['completion', 'vision', 'thinking'])(path, res) || streamAnswer(res, JSON.stringify(good));
    await analyzePhoto(provider({ model: 'qwen3-vl:2b' }), vocab, photo, '건축', opts);
    expect(chats[1]!.think).toBe(false);
  });

  it('보내는 설정: 답 길이 상한(분야별)·기억·반복 억제·칸별 글자 수 상한', async () => {
    handler = (path, _b, res) => showWith(['vision'])(path, res) || streamAnswer(res, JSON.stringify(good));
    await analyzePhoto(provider(), vocab, photo, '전시', { ...opts, numCtx: 16384, repeatPenalty: 1.1 });
    expect(chats[0]!.stream).toBe(true);
    expect(chats[0]!.options).toEqual({ num_ctx: 16384, temperature: 0.2, num_predict: 1536, repeat_penalty: 1.1 });
    expect(chats[0]!.format.properties.ocr_text.maxLength).toBe(1500);
    expect(chats[0]!.messages[0].content).toContain('ocr_text 는 최대 1500자');

    chats = [];
    await analyzePhoto(provider(), vocab, photo, '건축', { analyzeMaxPx: 1024, analyzeMaxPxText: 1280, fieldLimits: false });
    expect(chats[0]!.options).toEqual({ num_ctx: 8192, temperature: 0.2 });
    expect(chats[0]!.format.properties.ocr_text.maxLength).toBeUndefined();
  });

  it('Ollama 가 글자 수 상한을 이해하지 못하면 빼고 다시 보낸다', async () => {
    handler = (path, body, res) => {
      if (showWith(['vision'])(path, res)) return;
      if (body!.format.properties.ocr_text.maxLength) return res.writeHead(400).end(JSON.stringify({ error: 'invalid format schema: maxLength' }));
      streamAnswer(res, JSON.stringify(good));
    };
    const out = await analyzePhoto(provider(), vocab, photo, '건축', opts);
    expect(out.result.title).toBe('노출콘크리트 계단실');
    expect(chats.map((c) => c.format.properties.ocr_text.maxLength)).toEqual([300, undefined]);
  });

  it('끝없이 같은 말을 쓰는 AI: 몇 초 안에 끊고, 짧게 한 번 다시 시도해 성공', async () => {
    let n = 0;
    handler = (path, _b, res) => {
      if (showWith(['vision'])(path, res)) return;
      if (++n === 1) return streamForever(res, '{"domain":"건축","ocr_text":"', '콘크리트 벽에 빛이 스며든다. ');
      streamAnswer(res, JSON.stringify(good));
    };
    const started = Date.now();
    const retries: string[] = [];
    const out = await analyzePhoto(provider({ timeoutMs: 120_000 }), vocab, photo, '건축', { ...opts, onRetry: (r) => retries.push(r) });
    expect(Date.now() - started).toBeLessThan(3000);
    expect(out).toMatchObject({ attempts: 2, retryReason: 'repetition' });
    expect(retries).toEqual(['repetition']);
    // 다시 시도: 더 짧게, 무작위성 조금 높게
    expect(chats[1]!.options.temperature).toBe(SHORT_RETRY_TEMPERATURE);
    expect(chats[1]!.format.properties.ocr_text.maxLength).toBe(100);
    expect(chats[1]!.messages[0].content).toContain('아주 짧게');
    // 연결을 끊어 Ollama 도 쓰기를 멈췄다
    await new Promise((r) => setTimeout(r, 50));
    expect(closedEarly).toBe(1);
  });

  it('다시 시도해도 반복이면 "말 반복" 실패, 끊기기 직전 글을 남긴다', async () => {
    handler = (path, _b, res) => showWith(['vision'])(path, res) || streamForever(res, '{"domain":"건축","standard_tags":[', '"노출콘크리트",');
    const err = (await analyzePhoto(provider({ timeoutMs: 120_000 }), vocab, photo, '건축', opts).catch((e) => e)) as AnalysisError;
    expect(err.code).toBe('repetition');
    expect(err.stored).toMatch(/^말 반복: 같은 말을 연달아 써서 .*초에 끊었습니다: "노출콘크리트.*\(다시 시도해도 반복\)$/);
    expect(err.partial).toContain('"노출콘크리트","노출콘크리트"');
    expect(chats).toHaveLength(2);
  });

  it('반복 감지기를 끄면 끊지 않는다 (시간 초과까지 감) — 지금 설정 비교용', async () => {
    handler = (path, _b, res) => showWith(['vision'])(path, res) || streamForever(res, '{"ocr_text":"', '빛이 스며드는 콘크리트 벽. ');
    const err = (await analyzePhoto(provider({ timeoutMs: 400 }), vocab, photo, '건축', { ...opts, repetitionGuard: false }).catch((e) => e)) as AnalysisError;
    expect(err.code).toBe('timeout');
    expect(err.detail).toMatch(/0\.4초 안에 답을 끝내지 못했습니다 \(\d+자 쓰는 중/);
    expect(err.partial).toContain('빛이 스며드는 콘크리트 벽.');
  });

  it('생각하는 모델이 생각만 하다 시간 초과: 생각 글을 남긴다', async () => {
    handler = (path, _b, res) => {
      if (showWith(['vision', 'thinking'])(path, res)) return;
      const send = ndjson(res);
      let i = 0;
      const timer = setInterval(() => send({ message: { role: 'assistant', content: '', thinking: `생각 ${i++} ` }, done: false }), 5);
      res.on('close', () => clearInterval(timer));
    };
    const err = (await analyzePhoto(provider({ model: 'qwen3-vl:2b', timeoutMs: 300 }), vocab, photo, '건축', opts).catch((e) => e)) as AnalysisError;
    expect(err.code).toBe('timeout');
    expect(err.detail).toContain('생각 글만');
    expect(err.thinking).toContain('생각 0');
  });

  it('답 길이 상한에서 끊김: 설명 칸이면 앞부분을 살려 쓴다', async () => {
    const cut = JSON.stringify(good).slice(0, -8);
    handler = (path, _b, res) => showWith(['vision'])(path, res) || streamAnswer(res, cut, { done_reason: 'length' });
    const out = await analyzePhoto(provider(), vocab, photo, '건축', opts);
    expect(out).toMatchObject({ attempts: 1, truncated: true });
    expect(out.result.tags).toEqual(['노출콘크리트', '계단실']);
  });

  it('답 길이 상한에서 끊김: 사진 속 글자 칸이면 짧게 다시, 그래도 안 되면 "길이 초과"', async () => {
    handler = (path, _b, res) => showWith(['vision'])(path, res) || streamAnswer(res, `{"domain":"전시","ocr_text":"${Array.from({ length: 60 }, (_, i) => `${i + 1}번째 줄의 서로 다른 전시 글`).join(' ')}`, { done_reason: 'length' });
    const err = (await analyzePhoto(provider(), vocab, photo, '전시', opts).catch((e) => e)) as AnalysisError;
    expect(err.code).toBe('too_long');
    expect(err.stored).toContain('길이 초과: 답 길이 상한(1536토큰)까지');
    expect(err.partial).toContain('60번째 줄');
    expect(chats).toHaveLength(2);
    expect(chats[1]!.format.properties.ocr_text.maxLength).toBe(600);
  });
});
