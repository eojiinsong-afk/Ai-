/** 14단계: Gemini 하나만 · 키 설정 (.env 쓰기 · 화면 창구 · 키를 넣으면 멈췄던 분석이 이어짐) */
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { analyzeOptionsFrom, createProvider } from '../../src/server/ai';
import { GeminiProvider } from '../../src/server/ai/gemini';
import { buildApp } from '../../src/server/app';
import { type AppConfig, parseConfig, readEnvFile } from '../../src/server/config';
import { type Db, openDb } from '../../src/server/db/db';
import { countByStatus } from '../../src/server/db/repo/photos';
import { ensureDataDir } from '../../src/server/data-dir';
import { applyEnvKeys, cleanKey, maskKey, writeEnvKeys } from '../../src/server/env-file';
import { EventBus, type LiveEvent } from '../../src/server/events/bus';
import { AnalysisQueue } from '../../src/server/queue/worker';
import { isLocalRequest, kakaoOrigins } from '../../src/server/routes/settings';
import { VocabularyStore } from '../../src/server/vocab/vocabulary';

const GOOD = 'AIzaSyGOOD_key-0123456789abcdefghijklm';
const KAKAO = '0123456789abcdef0123456789ABCDEF';

describe('.env 에 키 적기', () => {
  it('있는 줄은 그 자리에서 값만 바꾸고, 다른 줄·주석은 그대로', () => {
    const before = '# 설명\nPORT=4310\nGEMINI_API_KEY=\n# 카카오\nVITE_KAKAO_JS_KEY=old\nPDF_AUTHOR=Eojin SONG\n';
    const after = applyEnvKeys(before, { GEMINI_API_KEY: GOOD, VITE_KAKAO_JS_KEY: KAKAO });
    expect(after).toBe(`# 설명\nPORT=4310\nGEMINI_API_KEY=${GOOD}\n# 카카오\nVITE_KAKAO_JS_KEY=${KAKAO}\nPDF_AUTHOR=Eojin SONG\n`);
  });

  it('없으면 맨 아래에 붙이고, 주석 처리된 줄이 있으면 그 줄을 살린다', () => {
    expect(applyEnvKeys('PORT=4310', { GEMINI_API_KEY: GOOD })).toBe(`PORT=4310\n\n# ── [키 설정] 으로 적은 키 ──\nGEMINI_API_KEY=${GOOD}\n`);
    expect(applyEnvKeys('# GEMINI_API_KEY=\nPORT=1\n', { GEMINI_API_KEY: GOOD })).toBe(`GEMINI_API_KEY=${GOOD}\nPORT=1\n`);
    expect(applyEnvKeys('', { VITE_KAKAO_JS_KEY: KAKAO })).toBe(`# ── [키 설정] 으로 적은 키 ──\nVITE_KAKAO_JS_KEY=${KAKAO}\n`);
  });

  it('같은 이름이 두 줄이면 첫 줄만 쓰고 나머지는 주석, 예전 이름 KAKAO_JS_KEY 도 주석으로', () => {
    const after = applyEnvKeys('GEMINI_API_KEY=a\nGEMINI_API_KEY=b\nKAKAO_JS_KEY=old\n', { GEMINI_API_KEY: GOOD, VITE_KAKAO_JS_KEY: KAKAO });
    const vars: Record<string, string> = {};
    for (const l of after.split('\n')) {
      const m = /^([A-Z_]+)=(.*)$/.exec(l);
      if (m && !(m[1]! in vars)) vars[m[1]!] = m[2]!;
    }
    expect(vars).toEqual({ GEMINI_API_KEY: GOOD, VITE_KAKAO_JS_KEY: KAKAO });
    expect(after).toContain('# GEMINI_API_KEY=b');
    expect(after).toContain('# KAKAO_JS_KEY=old');
  });

  it('윈도 줄바꿈(CRLF)은 그대로 둔다', () => {
    expect(applyEnvKeys('PORT=1\r\nGEMINI_API_KEY=\r\n', { GEMINI_API_KEY: GOOD })).toBe(`PORT=1\r\nGEMINI_API_KEY=${GOOD}\r\n`);
  });

  it('파일에 쓰고 dotenv 로 다시 읽힌다 — .env 가 없으면 .env.example 을 바탕으로 만든다', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fa-env-'));
    fs.writeFileSync(path.join(dir, '.env.example'), '# 예시\nPORT=4310\nGEMINI_API_KEY=\nVITE_KAKAO_JS_KEY=\n');
    expect(writeEnvKeys(dir, { GEMINI_API_KEY: GOOD }).created).toBe(true);
    expect(writeEnvKeys(dir, { VITE_KAKAO_JS_KEY: KAKAO }).created).toBe(false);
    expect(readEnvFile(dir)).toEqual({ PORT: '4310', GEMINI_API_KEY: GOOD, VITE_KAKAO_JS_KEY: KAKAO });
    if (process.platform !== 'win32') expect(fs.statSync(path.join(dir, '.env')).mode & 0o777).toBe(0o600);
    expect(fs.readdirSync(dir).sort()).toEqual(['.env', '.env.example']); // 임시 파일이 남지 않는다
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('붙여 넣은 키 다듬기', () => {
  it('공백·따옴표·이름표·KakaoAK 머리말을 걷어 낸다', () => {
    expect(cleanKey('GEMINI_API_KEY', `  "${GOOD}"\n`)).toBe(GOOD);
    expect(cleanKey('GEMINI_API_KEY', `GEMINI_API_KEY=${GOOD}`)).toBe(GOOD);
    expect(cleanKey('VITE_KAKAO_JS_KEY', `VITE_KAKAO_JS_KEY='${KAKAO}'`)).toBe(KAKAO);
    expect(cleanKey('VITE_KAKAO_JS_KEY', `KakaoAK ${KAKAO}`)).toBe(KAKAO);
    expect(cleanKey('GEMINI_API_KEY', '   ')).toBe('');
  });

  it('틀린 모양은 이유를 한국어로', () => {
    expect(() => cleanKey('GEMINI_API_KEY', 'AIza 1234 5678 9012 3456 7890')).toThrow('빈칸');
    expect(() => cleanKey('GEMINI_API_KEY', 'AIza123')).toThrow('너무 짧습니다');
    expect(() => cleanKey('GEMINI_API_KEY', 'AIza#12345678901234567890')).toThrow('쓸 수 없는 글자');
    expect(() => cleanKey('VITE_KAKAO_JS_KEY', 'abc123')).toThrow('32자입니다 (지금 6자)');
  });

  it('가린 모양: 앞 4자 + 끝 4자', () => {
    expect(maskKey(GOOD)).toBe('AIza••••••jklm');
    expect(maskKey('')).toBe('');
    expect(maskKey('short')).toBe('•••••');
  });
});

describe('키 설정 창구 보안', () => {
  it('이 컴퓨터(127.0.0.1)에서, 이 컴퓨터 주소로 연 화면만', () => {
    expect(isLocalRequest({ ip: '127.0.0.1', headers: {} })).toBe(true);
    expect(isLocalRequest({ ip: '::1', headers: { origin: 'http://localhost:4310' } })).toBe(true);
    expect(isLocalRequest({ ip: '127.0.0.1', headers: { origin: 'http://127.0.0.1:5173' } })).toBe(true);
    expect(isLocalRequest({ ip: '127.0.0.1', headers: { origin: 'https://evil.example' } })).toBe(false);
    expect(isLocalRequest({ ip: '192.168.0.12', headers: { origin: 'http://localhost:4310' } })).toBe(false);
    expect(isLocalRequest({ ip: '127.0.0.1', headers: { origin: 'null' } })).toBe(false);
  });

  it('카카오에 등록할 도메인: localhost · 127.0.0.1 (+ 지금 연 주소)', () => {
    expect(kakaoOrigins(4310)).toEqual(['http://localhost:4310', 'http://127.0.0.1:4310']);
    expect(kakaoOrigins(4310, 'http://localhost:4310')).toHaveLength(2);
    expect(kakaoOrigins(4310, 'http://localhost:5173')).toContain('http://localhost:5173');
  });
});

// ── 가짜 Gemini: GOOD 키만 받아 준다 ──
let gemini: http.Server;
let geminiUrl: string;
let generated = 0;
beforeAll(async () => {
  gemini = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const send = (status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      if (req.headers['x-goog-api-key'] !== GOOD) return send(400, { error: { message: 'API key not valid. Please pass a valid API key.' } });
      if (req.method === 'GET') return send(200, { displayName: 'Gemini Test' });
      generated++;
      const text = JSON.stringify({ domain: '건축', ocr_text: '', title: '계단', standard_tags: ['계단실'], extra_tags: [], description: '' });
      send(200, { candidates: [{ content: { parts: [{ text }] } }], usageMetadata: {} });
    });
  });
  await new Promise<void>((r) => gemini.listen(0, '127.0.0.1', r));
  geminiUrl = `http://127.0.0.1:${(gemini.address() as AddressInfo).port}`;
});
afterAll(() => {
  gemini.closeAllConnections();
  gemini.close();
});

let dataDir: string;
let envRoot: string;
let db: Db;
let app: FastifyInstance;
let queue: AnalysisQueue;
let provider: GeminiProvider;
let config: AppConfig;
let events: LiveEvent[];

beforeEach(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fa-keys-'));
  envRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fa-keys-env-'));
  fs.writeFileSync(path.join(envRoot, '.env'), '# 내 설정\nPORT=4310\nGEMINI_API_KEY=\nPDF_AUTHOR=Me\n');
  config = parseConfig({ DATA_DIR: dataDir, HEIC_DECODER: 'libheif', GEMINI_BASE_URL: geminiUrl, GEMINI_MODEL: 'gemini-test' });
  ensureDataDir(dataDir);
  db = openDb(dataDir);
  const vocabStore = new VocabularyStore(dataDir);
  provider = createProvider(config);
  const bus = new EventBus();
  events = [];
  bus.on((e) => events.push(e));
  queue = new AnalysisQueue({ db, dataDir, vocab: () => vocabStore.vocabulary, provider, analyzeOptions: { ...analyzeOptionsFrom(config), analyzeMaxPx: 128, analyzeMaxPxText: 128 }, pairingWindowSec: 120, recheckMs: 60_000 });
  app = await buildApp({ config, db, vocabStore, provider, queue, bus }, { serveWeb: false, envRoot });
  generated = 0;
});
afterEach(async () => {
  await queue.stop();
  await app.close();
  db.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.rmSync(envRoot, { recursive: true, force: true });
});

const postKeys = (payload: object, origin = 'http://localhost:4310') => app.inject({ method: 'POST', url: '/api/settings/keys', payload, headers: { origin } });

async function upload(bookId: string) {
  const bytes = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#a85' } }).jpeg().toBuffer();
  const boundary = '----fa' + Math.random().toString(16).slice(2);
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.jpg"\r\nContent-Type: application/octet-stream\r\n\r\n`),
    bytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return app.inject({ method: 'POST', url: `/api/books/${bookId}/photos`, payload: body, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } });
}
async function waitFor(cond: () => boolean, ms = 4000) {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('시간 안에 끝나지 않음');
    await new Promise((r) => setTimeout(r, 15));
  }
}

describe('키 설정 창구', () => {
  it('키가 없으면: 엔진 상태 no_key, 화면 설정에 키 없음 표시, 키 전체는 절대 돌려주지 않는다', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/state' })).json().ai).toMatchObject({ state: 'no_key' });
    expect((await app.inject({ method: 'GET', url: '/api/config' })).json()).toMatchObject({ aiProvider: 'gemini', aiReady: false, geminiKeySet: false, kakaoKeySet: false });
    const view = (await app.inject({ method: 'GET', url: '/api/settings/keys', headers: { host: 'localhost:4310' } })).json();
    expect(view).toMatchObject({ gemini: { set: false, masked: '', model: 'gemini-test' }, kakao: { set: false }, kakaoOrigins: ['http://localhost:4310', 'http://127.0.0.1:4310'] });
    expect(view.envFile).toBe(`${envRoot}/.env`);
  });

  it('사진을 넣어도 실패로 쌓지 않고 멈춰 기다리다가, [키 설정] 으로 키를 넣으면 껐다 켜지 않고 바로 이어서 분석', async () => {
    const { book } = (await app.inject({ method: 'POST', url: '/api/books', payload: { folderName: '202612_키 시험' } })).json();
    queue.start();
    expect((await upload(book.id)).statusCode).toBeLessThan(300);
    await waitFor(() => queue.state === 'paused');
    expect(countByStatus(db)).toMatchObject({ pending: 1, failed: 0 });
    expect(queue.pausedBecause).toContain('[키 설정]');

    // 틀린 키: 저장은 되지만 Google 이 준 문장으로 알려 주고, 분석은 계속 멈춰 있다
    const bad = await postKeys({ GEMINI_API_KEY: 'AIzaSyWRONG_key-0123456789abcdefghijk' });
    expect(bad.statusCode).toBe(200);
    expect(bad.json().gemini_check).toMatchObject({ ok: false, message: expect.stringContaining('API key not valid') });
    await new Promise((r) => setTimeout(r, 60));
    expect(countByStatus(db)).toMatchObject({ pending: 1, done: 0 });

    // 맞는 키: .env 에 적히고, 확인 성공, 대기열이 깨어나 분석 완료
    const ok = await postKeys({ GEMINI_API_KEY: ` "${GOOD}" `, VITE_KAKAO_JS_KEY: KAKAO });
    expect(ok.statusCode).toBe(200);
    const body = ok.json();
    expect(body.gemini_check).toEqual({ ok: true, message: '연결됨 — Gemini Test' });
    expect(body.gemini).toEqual({ set: true, masked: maskKey(GOOD), model: 'gemini-test' });
    expect(body.kakao).toEqual({ set: true, masked: maskKey(KAKAO) });
    expect(JSON.stringify(body)).not.toContain(GOOD);
    await waitFor(() => countByStatus(db).done === 1);
    expect(generated).toBe(1);
    expect(readEnvFile(envRoot)).toEqual({ PORT: '4310', GEMINI_API_KEY: GOOD, PDF_AUTHOR: 'Me', VITE_KAKAO_JS_KEY: KAKAO });
    expect(fs.readFileSync(path.join(envRoot, '.env'), 'utf8').startsWith('# 내 설정\nPORT=4310\n')).toBe(true);
    expect(config.kakao.jsKey).toBe(KAKAO);
    expect((await app.inject({ method: 'GET', url: '/api/config' })).json()).toMatchObject({ kakaoJsKey: KAKAO, aiReady: true, geminiKeySet: true, kakaoKeySet: true });
    expect(events.filter((e) => e.type === 'settings-changed')).toHaveLength(2);
  });

  it('다른 사이트에서 보낸 요청·틀린 모양의 키는 거절하고 .env 를 건드리지 않는다', async () => {
    const before = fs.readFileSync(path.join(envRoot, '.env'), 'utf8');
    expect((await postKeys({ GEMINI_API_KEY: GOOD }, 'https://evil.example')).statusCode).toBe(403);
    const short = await postKeys({ VITE_KAKAO_JS_KEY: 'abc' });
    expect(short.statusCode).toBe(400);
    expect(short.json().error).toContain('32자');
    expect((await postKeys({})).json().error).toBe('바꿀 키가 없습니다');
    expect(fs.readFileSync(path.join(envRoot, '.env'), 'utf8')).toBe(before);
  });

  it('지금 키로 연결만 다시 확인', async () => {
    await postKeys({ GEMINI_API_KEY: GOOD });
    const r = (await app.inject({ method: 'POST', url: '/api/settings/keys/check', headers: { origin: 'http://127.0.0.1:4310' } })).json();
    expect(r.gemini_check).toMatchObject({ ok: true });
  });
});
