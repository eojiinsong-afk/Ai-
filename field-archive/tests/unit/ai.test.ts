import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { analyzePhoto } from '../../src/server/ai/analyze';
import { AnalysisError, errorCodeFromStored } from '../../src/server/ai/errors';
import { prepareAnalysisImage } from '../../src/server/ai/image';
import { OllamaProvider, type OllamaOptions } from '../../src/server/ai/ollama';
import { cleanDescription, cleanOcr, cleanTitle, postprocess } from '../../src/server/ai/postprocess';
import { buildPrompt } from '../../src/server/ai/prompts';
import { buildSlotSchema, parseRawAnalysis, type RawAnalysis } from '../../src/server/ai/schema';
import { SEED_PATH, Vocabulary, type VocabularyData } from '../../src/server/vocab/vocabulary';

const seed = JSON.parse(fs.readFileSync(SEED_PATH, 'utf8')) as VocabularyData;
const vocab = new Vocabulary(seed);

// ── 가짜 Ollama ──
interface Received {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
}
type Handler = (req: Received, res: http.ServerResponse) => unknown;

let server: http.Server;
let baseUrl: string;
let handler: Handler;
let received: Received[];
/** 분석 요청만 (모델 기능 확인 요청은 빼고) */
const chats = () => received.filter((r) => r.path === '/api/chat');

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', async () => {
      const r: Received = { method: req.method!, path: req.url!, body: raw ? JSON.parse(raw) : null };
      received.push(r);
      try {
        await handler(r, res);
      } catch {
        if (!res.headersSent) res.writeHead(500).end('{}');
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  received = [];
  handler = (_req, res) => res.writeHead(500).end('{}');
});

const json = (res: http.ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

const chatReply = (content: string, extra: Record<string, unknown> = {}) => ({
  model: 'qwen3-vl:2b',
  message: { role: 'assistant', content },
  done: true,
  total_duration: 3_200_000_000,
  load_duration: 12_000_000,
  prompt_eval_count: 812,
  eval_count: 96,
  ...extra,
});

/** 칸 나눠 답하기의 빈 칸들 */
const EMPTY_SLOTS = { setting: '', program: '', materials: [], elements: [], shot_type: '', medium: [], themes: [] };

/** 예전 양식(태그 한꺼번에)으로 온 답도 받아 준다 */
const goodAnswer: RawAnalysis = {
  ...EMPTY_SLOTS,
  domain: '건축',
  ocr_text: '',
  title: '"노출 콘크리트 계단실."',
  standard_tags: ['노출콘크리트', '계단실', '천창', '자연광'],
  extra_tags: ['나무', '곡선'],
  description: '천창에서 내려온 빛이 노출콘크리트 벽을 따라 번진다.',
};

const provider = (o: Partial<OllamaOptions> = {}) =>
  new OllamaProvider({
    host: baseUrl,
    model: 'qwen3-vl:2b',
    keepAlive: '30m',
    numCtx: 16384,
    temperature: 0.2,
    think: false,
    timeoutMs: 5000,
    ...o,
  });

let photo: Buffer;
beforeAll(async () => {
  photo = await sharp({ create: { width: 2000, height: 1500, channels: 3, background: '#8899aa' } }).webp().toBuffer();
});
const sizes = { analyzeMaxPx: 1024, analyzeMaxPxText: 1280 };

describe('답 양식', () => {
  it('건축: 실내외 → 용도 → 재료 → 요소 칸, 객관식 칸은 그 기준의 단어만', () => {
    const s = buildSlotSchema('건축', vocab, true) as { properties: Record<string, any>; required: string[] };
    expect(Object.keys(s.properties)).toEqual(['setting', 'program', 'material_evidence', 'materials', 'elements', 'ocr_text', 'title', 'description']);
    expect(s.required).toHaveLength(8);
    expect(s.properties.setting.enum).toEqual(['실내', '실외', '반외부']);
    expect(s.properties.program).toEqual({ type: 'string' }); // 단어장에 없는 공간도 쓸 수 있게 자유 답
    expect(s.properties.materials.maxItems).toBe(2);
    expect(s.properties.materials.items.enum).toContain('노출콘크리트');
    expect(s.properties.materials.items.enum).not.toContain('파사드');
    expect(s.properties.elements.items.enum).toEqual(expect.arrayContaining(['천창', '처마', '자연광']));
    expect(s.properties.elements.items.enum).not.toContain('목재');
  });

  it('전시: 촬영 대상 → 사진 속 글자 → 매체·주제 칸, 캡션·서문 태그는 촬영 대상으로만', () => {
    const s = buildSlotSchema('전시', vocab, true) as { properties: Record<string, any> };
    expect(Object.keys(s.properties)).toEqual(['shot_type', 'ocr_text', 'medium', 'themes', 'title', 'description']);
    expect(s.properties.shot_type.enum).toEqual(['작품', '작품캡션', '전시서문·월텍스트', '기타 기록', '전시공간']);
    expect(s.properties.medium.items.enum).toEqual(expect.arrayContaining(['건축모형', '연표·타임라인']));
    expect(s.properties.medium.items.enum).not.toContain('작품캡션');
    expect(s.properties.themes.items.enum).toContain('타이포그래피');
  });

  it('글자 수 상한과 막지 않는 양식 (비교 시험용)', () => {
    const limited = buildSlotSchema('건축', vocab, true, { ocr: 300, title: 60, description: 400, program: 20 }) as { properties: Record<string, any> };
    expect(limited.properties.program.maxLength).toBe(20);
    expect(limited.properties.ocr_text.maxLength).toBe(300);
    const free = buildSlotSchema('건축', vocab, false) as { properties: Record<string, any> };
    expect(free.properties.materials.items).toEqual({ type: 'string', maxLength: 30 });
  });

  it('받은 답 읽기: 정상, ``` 감싸기, 빠진 칸, 쉼표 문자열 태그', () => {
    expect(parseRawAnalysis(JSON.stringify(goodAnswer))).toEqual({ ok: true, value: goodAnswer });
    expect(parseRawAnalysis('```json\n{"domain":"전시","title":"x"}\n```')).toMatchObject({
      ok: true,
      value: { domain: '전시', title: 'x', standard_tags: [], extra_tags: [], ocr_text: '', description: '' },
    });
    expect(parseRawAnalysis('{"standard_tags":"목재, 처마","title":null,"ocr_text":1971}')).toMatchObject({
      ok: true,
      value: { standard_tags: ['목재', ' 처마'], title: '', ocr_text: '1971' },
    });
  });

  it('깨진 답은 이유를 알려 준다', () => {
    expect(parseRawAnalysis('')).toMatchObject({ ok: false, reason: '빈 답이 왔습니다' });
    expect(parseRawAnalysis('사진에는 계단이 있습니다')).toMatchObject({ ok: false, reason: expect.stringContaining('JSON 이 아닌') });
    expect(parseRawAnalysis('[1,2]')).toMatchObject({ ok: false, reason: '답이 객체 형태가 아닙니다' });
    expect(parseRawAnalysis('{"domain": "건축", "title": "계단')).toMatchObject({ ok: false });
  });
});

describe('답 정리', () => {
  it('동의어는 표준 태그로, 보조 태그 칸의 단어장 단어도 표준으로', () => {
    const r = postprocess(goodAnswer, vocab, '건축');
    expect(r.tags).toEqual(['노출콘크리트', '계단실', '천창', '자연광', '목재']);
    expect(r.extraTags).toEqual(['곡선']);
    expect(r.title).toBe('노출 콘크리트 계단실');
  });

  it('분야가 이상하면 책 분야를 따른다', () => {
    expect(postprocess({ ...goodAnswer, domain: '기타' }, vocab, '전시').domain).toBe('전시');
    expect(postprocess({ ...goodAnswer, domain: ' 전시 ' }, vocab, '건축').domain).toBe('전시');
  });

  it('제목: 따옴표·마침표·줄바꿈 정리, 40자 제한, "없음"은 빈칸', () => {
    expect(cleanTitle('「김수근, 공간 사옥\n모형」.')).toBe('김수근, 공간 사옥 모형');
    expect(cleanTitle('가'.repeat(60))).toHaveLength(40);
    expect(cleanTitle('없음')).toBe('');
  });

  it('설명: 한 줄로, 길면 문장 끝에서 자른다', () => {
    expect(cleanDescription('빛이\n  번진다.')).toBe('빛이 번진다.');
    const long = '천창에서 빛이 내려온다. '.repeat(30);
    const cut = cleanDescription(long);
    expect([...cut].length).toBeLessThanOrEqual(300);
    expect(cut.endsWith('다.')).toBe(true);
  });

  it('사진 속 글자: 줄바꿈은 살리고 빈 줄·공백만 정리, "없음"은 빈칸', () => {
    expect(cleanOcr('  김수근   \r\n공간 사옥 모형\n\n\n\n1971  ')).toBe('김수근\n공간 사옥 모형\n\n1971');
    expect(cleanOcr('텍스트 없음')).toBe('');
    expect(cleanOcr('N/A')).toBe('');
  });
});

describe('지시문', () => {
  it('건축: 칸별 규칙, 빈칸 허용, 칸마다 그 기준의 단어만 보여 준다', () => {
    const p = buildPrompt('건축', vocab).system;
    expect(p).toContain('절대 추측하지 않는다');
    expect(p).toContain('빈칸이 틀린 답보다 낫습니다');
    expect(p).toContain('비슷한 목록 단어로 바꾸지 말고');
    expect(p).toMatch(/materials:[^\n]*\n(?:\s*·[^\n]*\n)*\s*고를 수 있는 단어: 노출콘크리트, 적벽돌/);
    expect(p).toContain('기본값은 빈 목록');
    expect(p).toContain('거푸집 이음매');
    // 전시 단어 목록은 건축 지시문에 없다 (짧은 지시문 = 적은 토큰)
    expect(p).not.toContain('작품캡션');
    expect(p).not.toContain('standard_tags');
  });

  it('전시: 촬영 대상을 먼저, 사진 속 글자는 지어내지 않는다', () => {
    const p = buildPrompt('전시', vocab).system;
    expect(p.indexOf('shot_type')).toBeLessThan(p.indexOf('ocr_text'));
    expect(p).toContain('지어내지 말고 건너뛴다');
    expect(p).toContain('"작품캡션"');
    expect(p).not.toContain('노출콘크리트');
  });

  it('지시문에 구체적인 예시 제목이 없다 (작은 모델이 그대로 베껴 쓰는 문제)', () => {
    for (const d of ['건축', '전시'] as const) {
      const p = buildPrompt(d, vocab).system;
      expect(p).not.toMatch(/예:\s*"/);
      expect(p).not.toContain('노출콘크리트 계단실과 천창');
      expect(p).not.toContain('공간 사옥');
      expect(p).not.toContain('목재 건축모형');
    }
    expect(buildPrompt('건축', vocab).system).toContain('다른 사진에도 똑같이 붙일 수 있는 일반적인 제목은 피한다');
    expect(buildPrompt('전시', vocab).system).toContain('ocr_text 에 없는 이름·연도·작품명은 절대 쓰지 않는다');
  });

  it('지시문의 설명 단어를 그대로 옮긴 제목은 빈칸으로', () => {
    expect(cleanTitle('작가명, 작품명 (연도)')).toBe('');
    expect(cleanTitle('전시 제목')).toBe('');
    expect(cleanTitle('아르텍, 스툴 60 (1933)')).toBe('아르텍, 스툴 60 (1933)');
  });

  it('화면에서 추가한 단어도 지시문에 들어간다', () => {
    const data = structuredClone(seed);
    data.domains['건축']['사용자 추가'] = ['쪽마루'];
    expect(buildPrompt('건축', new Vocabulary(data)).system).toMatch(/고를 수 있는 단어: [^\n]*노출콘크리트[^\n]*쪽마루/);
  });
});

describe('분석용 사진', () => {
  it('건축 1024px · 전시 1280px JPEG, 작은 사진은 키우지 않음', async () => {
    const a = await prepareAnalysisImage(photo, 1024);
    expect([a.width, a.height]).toEqual([1024, 768]);
    expect(Buffer.from(a.base64, 'base64').subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    const e = await prepareAnalysisImage(photo, 1280);
    expect([e.width, e.height]).toEqual([1280, 960]);
    const small = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#fff' } }).png().toBuffer();
    expect((await prepareAnalysisImage(small, 1024)).width).toBe(300);
  });

  it('사진이 아니면 사진 오류', async () => {
    await expect(prepareAnalysisImage(Buffer.from('nope'), 1024)).rejects.toMatchObject({ code: 'image_error' });
  });
});

describe('Ollama 연결 (가짜 Ollama 로 시험)', () => {
  it('보내는 내용: 모델·생각 모드 끔·설정값·양식·사진', async () => {
    handler = (_r, res) => json(res, 200, chatReply(JSON.stringify(goodAnswer)));
    const out = await analyzePhoto(provider(), vocab, photo, '건축', sizes);
    expect(chats()).toHaveLength(1);
    const body = chats()[0]!.body!;
    expect(chats()[0]!.path).toBe('/api/chat');
    expect(body).toMatchObject({
      model: 'qwen3-vl:2b',
      stream: true,
      think: false,
      keep_alive: '30m',
      options: { num_ctx: 16384, temperature: 0.2 },
    });
    expect((body.format as any).properties.elements.items.enum).toContain('천창');
    const messages = body.messages as Array<{ role: string; content: string; images?: string[] }>;
    expect(messages.map((m) => m.role)).toEqual(['system', 'user']);
    expect(messages[0]!.content).toContain('건축 답사 사진');
    expect(messages[1]!.images).toHaveLength(1);
    const sent = await sharp(Buffer.from(messages[1]!.images![0]!, 'base64')).metadata();
    expect([sent.width, sent.height]).toEqual([1024, 768]);

    expect(out.result).toMatchObject({ domain: '건축', title: '노출 콘크리트 계단실', extraTags: ['곡선'] });
    expect(out.attempts).toBe(1);
    expect(out.stats).toMatchObject({ totalMs: 3200, loadMs: 12, promptTokens: 812, outputTokens: 96 });
  });

  it('전시 책: 전시 지시문 + 1280px', async () => {
    handler = (_r, res) => json(res, 200, chatReply(JSON.stringify({ ...goodAnswer, domain: '전시' })));
    await analyzePhoto(provider(), vocab, photo, '전시', sizes);
    const messages = chats()[0]!.body!.messages as Array<{ content: string; images?: string[] }>;
    expect(messages[0]!.content).toContain('전시 관람 사진');
    expect((await sharp(Buffer.from(messages[1]!.images![0]!, 'base64')).metadata()).width).toBe(1280);
  });

  it('태그 자유 양식으로도 보낼 수 있다', async () => {
    handler = (_r, res) => json(res, 200, chatReply(JSON.stringify(goodAnswer)));
    await analyzePhoto(provider(), vocab, photo, '건축', { ...sizes, restrictTags: false });
    expect((chats()[0]!.body!.format as any).properties.materials.items).toEqual({ type: 'string', maxLength: 30 });
  });

  it('답 양식이 깨지면 한 번 더 묻고, 그래도 깨지면 답 양식 오류', async () => {
    let n = 0;
    handler = (r, res) => (r.path === '/api/chat' ? json(res, 200, chatReply(++n === 1 ? '{"title": "계단' : JSON.stringify(goodAnswer))) : json(res, 404, {}));
    const ok = await analyzePhoto(provider(), vocab, photo, '건축', sizes);
    expect(ok.attempts).toBe(2);

    received = [];
    handler = (_r, res) => json(res, 200, chatReply('잘 모르겠습니다'));
    const err = await analyzePhoto(provider(), vocab, photo, '건축', sizes).catch((e) => e);
    expect(err).toBeInstanceOf(AnalysisError);
    expect(err.code).toBe('parse_error');
    expect(err.stored).toMatch(/^답 양식 오류: 2번 시도했지만 JSON 이 아닌 답/);
    expect(chats()).toHaveLength(2);
  });

  it('모델이 없으면 모델 미설치', async () => {
    handler = (_r, res) => json(res, 404, { error: 'model "qwen3-vl:2b" not found, try pulling it first' });
    const err = await analyzePhoto(provider(), vocab, photo, '건축', sizes).catch((e) => e);
    expect(err.code).toBe('model_missing');
    expect(err.stored).toContain('모델 미설치: ');
    expect(err.stored).toContain('ollama pull qwen3-vl:2b');
  });

  it('Ollama 가 꺼져 있으면 Ollama 미실행', async () => {
    const closed = http.createServer();
    await new Promise<void>((r) => closed.listen(0, '127.0.0.1', r));
    const port = (closed.address() as AddressInfo).port;
    await new Promise<void>((r) => closed.close(() => r()));
    const err = await analyzePhoto(provider({ host: `http://127.0.0.1:${port}` }), vocab, photo, '건축', sizes).catch((e) => e);
    expect(err.code).toBe('ollama_unreachable');
    expect(err.stored).toMatch(/^Ollama 미실행: /);
  });

  it('제한 시간 안에 답이 없으면 시간 초과', async () => {
    handler = (_r, res) => {
      setTimeout(() => !res.destroyed && json(res, 200, chatReply(JSON.stringify(goodAnswer))), 1500);
    };
    const err = await analyzePhoto(provider({ timeoutMs: 300 }), vocab, photo, '건축', sizes).catch((e) => e);
    expect(err.code).toBe('timeout');
    expect(err.stored).toBe('시간 초과: 0.3초 안에 답이 없었습니다 (첫 글자도 나오지 않음 — 사진을 읽는 단계에서 멈춤)');
  });

  it('생각 모드를 모르는 모델이면 think 없이 다시 보낸다', async () => {
    handler = (r, res) =>
      'think' in r.body! ? json(res, 400, { error: 'model does not support thinking' }) : json(res, 200, chatReply(JSON.stringify(goodAnswer)));
    const p = provider();
    const out = await analyzePhoto(p, vocab, photo, '건축', sizes);
    expect(out.result.title).toBe('노출 콘크리트 계단실');
    expect(chats().map((r) => 'think' in r.body!)).toEqual([true, false]);
    // 다음부터는 처음부터 빼고 보낸다
    await analyzePhoto(p, vocab, photo, '건축', sizes);
    expect('think' in chats()[2]!.body!).toBe(false);
  });

  it('그 밖의 오류는 AI 오류', async () => {
    handler = (_r, res) => json(res, 500, { error: 'out of memory' });
    const err = await analyzePhoto(provider(), vocab, photo, '건축', sizes).catch((e) => e);
    expect(err.code).toBe('provider_error');
    expect(err.stored).toContain('out of memory');
  });

  it("':cloud' 모델은 만들 때부터 거부", () => {
    expect(() => provider({ model: 'qwen3-vl:235b-cloud' })).toThrow('외부로 전송');
  });

  it('예열: 빈 메시지 + keep_alive 30m', async () => {
    handler = (_r, res) => json(res, 200, { model: 'qwen3-vl:2b', done: true, done_reason: 'load' });
    const ms = await provider().warmup();
    expect(ms).toBeGreaterThanOrEqual(0);
    expect(chats()[0]!.body).toEqual({ model: 'qwen3-vl:2b', messages: [], keep_alive: '30m' });
  });

  it('상태: 꺼짐 / 모델 없음 / 준비됨 / 예열됨', async () => {
    const closed = provider({ host: 'http://127.0.0.1:1' });
    expect((await closed.status()).state).toBe('not_running');

    let loaded = false;
    let models = [{ name: 'qwen3-vl:2b-instruct' }];
    handler = (r, res) => {
      if (r.path === '/api/version') return json(res, 200, { version: '0.40.19' });
      if (r.path === '/api/tags') return json(res, 200, { models });
      if (r.path === '/api/ps')
        return json(res, 200, { models: loaded ? [{ name: 'qwen3-vl:2b', expires_at: '2026-12-04T20:00:00+09:00' }] : [] });
      return json(res, 404, {});
    };
    expect(await provider().status()).toMatchObject({ state: 'model_missing', version: '0.40.19' });
    models = [{ name: 'qwen3-vl:2b' }];
    expect(await provider().status()).toMatchObject({ state: 'ready', loaded: false });
    loaded = true;
    expect(await provider().status()).toMatchObject({ state: 'loaded', loaded: true, loadedUntil: '2026-12-04T20:00:00+09:00', message: 'qwen3-vl:2b 예열됨' });
  });
});

describe('오류 기록', () => {
  it('저장된 문장에서 오류 종류를 되찾는다', () => {
    expect(errorCodeFromStored(new AnalysisError('timeout', 'x').stored)).toBe('timeout');
    expect(errorCodeFromStored('Ollama 미실행: http://localhost:11434 에 연결할 수 없습니다')).toBe('ollama_unreachable');
    expect(errorCodeFromStored('알 수 없는 문장')).toBeNull();
    expect(errorCodeFromStored(null)).toBeNull();
  });
});
