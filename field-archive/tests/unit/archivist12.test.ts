/** 12단계: AI 훈련 사전 · 좌표 직접 입력 · 소재지 계산 · 녹음 음성 · Gemini 엔진 정보 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analyzeOptionsFrom, engineInfo } from '../../src/server/ai';
import { GeminiClient } from '../../src/server/ai/gemini';
import type { ProviderStatus, VisionProvider, VisionResponse } from '../../src/server/ai/provider';
import { normalizeClassName } from '../../src/server/archivist/catalog';
import { audioExtFor, normalizeAudioMime } from '../../src/server/archivist/run';
import { dropBanned, getTraining, programWords, trainingText } from '../../src/server/archivist/training';
import { SEED_BANNED, SEED_CATEGORIES } from '../../src/server/archivist/training-seed';
import { buildApp } from '../../src/server/app';
import { DEFAULT_GEMINI_MODEL, parseConfig } from '../../src/server/config';
import { ensureDataDir } from '../../src/server/data-dir';
import { type Db, openDb } from '../../src/server/db/db';
import { resetFromSnapshot, saveSnapshot } from '../../src/server/demo/snapshot';
import { EventBus } from '../../src/server/events/bus';
import { normalizeLatLng, parseCoordText } from '../../src/server/geo/places';
import { AnalysisQueue } from '../../src/server/queue/worker';
import { VocabularyStore } from '../../src/server/vocab/vocabulary';

class QuietAi implements VisionProvider {
  readonly name = 'fake';
  readonly model = 'fake-vl';
  async analyze(): Promise<VisionResponse> {
    return { text: '{}', stats: { totalMs: 1, loadMs: 0, promptTokens: 1, outputTokens: 1 } };
  }
  async status(): Promise<ProviderStatus> {
    return { state: 'ready', message: '준비됨', model: this.model, version: null, loaded: true, loadedUntil: null };
  }
  async warmup() {
    return 0;
  }
}

describe('AI 훈련 사전 (archivist-keyword-vocab.md)', () => {
  it('시드: 프로그램 43 · 시장 45 · 현대 45 · 공통 35 단어, 금지어 22개', () => {
    const n = (c: string) => SEED_CATEGORIES.find((x) => x.category === c)!.groups.flatMap((g) => g.words).length;
    expect([n('program'), n('540.시장'), n('540.현대'), n('common')]).toEqual([43, 45, 45, 35]);
    expect(SEED_BANNED).toHaveLength(22);
    expect(SEED_BANNED).toContain('건물');
  });

  it('처음 열면 데이터베이스에 채워지고, 지시문에 규칙·금지어·사전이 들어간다', () => {
    const db = openDb(':memory:');
    const t = getTraining(db);
    expect(programWords(t)).toContain('청소년센터');
    expect(t.rules).toHaveLength(4);
    const text = trainingText(t, 'dossier');
    expect(text).toContain('[금지어');
    expect(text).toContain('셔터 개조');
    expect(text).toContain('송판 무늬 콘크리트');
    // 사진 한 장용은 짧게 (사전은 빼고)
    expect(trainingText(t, 'photo')).not.toContain('송판 무늬 콘크리트');
    db.close();
  });

  it('금지어는 단독 키워드에서만 뺀다', () => {
    expect(dropBanned(['천장', '노출 천장', '계 단', '셔터 개조'], ['천장', '계단'])).toEqual(['노출 천장', '셔터 개조']);
  });

  it('프로그램 이름은 5글자 이상도 분류명으로 쓴다', () => {
    expect(normalizeClassName('청소년센터', [], ['청소년센터'])).toBe('청소년센터');
    expect(normalizeClassName('청소년센터', [])).toBe('청소년센터'); // 17단계: 8글자까지 그대로
  });
});

describe('좌표', () => {
  it('글자 숫자·뒤바뀐 위도/경도를 바로잡고, 엉뚱한 값은 거절한다', () => {
    expect(normalizeLatLng('37.4563', '126.7052')).toEqual({ lat: 37.4563, lng: 126.7052 });
    expect(normalizeLatLng(126.7052, 37.4563)).toEqual({ lat: 37.4563, lng: 126.7052 });
    expect(normalizeLatLng(0, 0)).toBeNull();
    expect(normalizeLatLng('abc', 1)).toBeNull();
    expect(parseCoordText('37.4563, 126.7052')).toEqual({ lat: 37.4563, lng: 126.7052 });
    expect(parseCoordText('위도 37.4563 경도 126.7052')).toEqual({ lat: 37.4563, lng: 126.7052 });
    expect(parseCoordText('37.4563')).toBeNull();
  });
});

describe('녹음 음성 MIME', () => {
  it('코덱 꼬리표를 떼고 Gemini 용으로 맞춘다', () => {
    expect(normalizeAudioMime('audio/webm;codecs=opus')).toBe('audio/webm');
    expect(normalizeAudioMime('audio/mp4')).toBe('audio/mp4');
    expect(normalizeAudioMime('audio/x-m4a')).toBe('audio/mp4');
    expect(normalizeAudioMime('memo.m4a')).toBe('audio/mp4');
    expect(audioExtFor('audio/webm;codecs=opus')).toBe('.webm');
    expect(audioExtFor('audio/mp4')).toBe('.m4a');
  });
});

describe('Gemini 엔진', () => {
  it('기본 모델 gemini-3.5-flash-lite, 사진 1280px, 엔진 이름표', () => {
    expect(DEFAULT_GEMINI_MODEL).toBe('gemini-3.5-flash-lite');
    const c = parseConfig({ DATA_DIR: '/tmp/x', GEMINI_API_KEY: 'k' });
    expect(c.gemini.model).toBe('gemini-3.5-flash-lite');
    expect(engineInfo(c).label).toBe('ENGINE: GEMINI · gemini-3.5-flash-lite');
    expect(analyzeOptionsFrom(c).analyzeMaxPx).toBe(1280);
    // 키가 없어도 엔진은 Gemini 하나 (키가 없다는 표시만)
    expect(engineInfo(parseConfig({ DATA_DIR: '/tmp/x' }))).toMatchObject({ provider: 'gemini', hasKey: false, label: 'ENGINE: GEMINI · gemini-3.5-flash-lite' });
  });

  it('Google 이 준 오류 문장을 그대로 기억해 알려 준다', async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response(JSON.stringify({ error: { message: 'models/gemini-x is not found' } }), { status: 404 })) as typeof fetch;
    try {
      const client = new GeminiClient({ apiKey: 'k', model: 'gemini-x', baseUrl: 'http://x', timeoutMs: 1000, sleep: async () => {} });
      await expect(client.generate('s', [{ text: 'u' }])).rejects.toThrow("Gemini 모델 'gemini-x' 을 찾을 수 없습니다 (.env 의 GEMINI_MODEL 확인): models/gemini-x is not found");
      expect(client.lastError?.message).toContain('is not found');
      const check = await client.check();
      expect(check.ok).toBe(false);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe('창구: 훈련 · 좌표 · 소재지 · 녹음', () => {
  let dataDir: string;
  let db: Db;
  let app: FastifyInstance;
  let queue: AnalysisQueue;
  beforeEach(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fa-12-'));
    const config = parseConfig({ DATA_DIR: dataDir });
    ensureDataDir(dataDir);
    db = openDb(dataDir);
    const vocabStore = new VocabularyStore(dataDir);
    const ai = new QuietAi();
    queue = new AnalysisQueue({ db, dataDir, vocab: () => vocabStore.vocabulary, provider: ai, analyzeOptions: { analyzeMaxPx: 64, analyzeMaxPxText: 64 }, pairingWindowSec: 120 });
    app = await buildApp({ config, db, vocabStore, provider: ai, queue, bus: new EventBus() }, { serveWeb: false });
  });
  afterEach(async () => {
    await queue.stop();
    await app.close();
    db.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => app.inject({ method, url, payload });

  it('사전 단어·금지어·규칙을 고치고, 기본 사전으로 되돌린다', async () => {
    let t = (await call('POST', '/api/training/words', { category: '540.시장', group: '경계·점유', word: '파라솔 점유' })).json();
    expect(t.categories.find((c: { category: string }) => c.category === '540.시장').groups.find((g: { group: string }) => g.group === '경계·점유').words).toContain('파라솔 점유');
    t = (await call('POST', '/api/training/banned', { word: '풍경' })).json();
    expect(t.banned).toContain('풍경');
    t = (await call('PUT', '/api/training/rules', { rules: ['규칙 하나', ''] })).json();
    expect(t.rules).toEqual(['규칙 하나']);
    expect((await call('POST', '/api/training/words', { category: '없는분류', word: 'x' })).statusCode).toBe(400);
    t = (await call('POST', '/api/training/reset')).json();
    expect(t.rules).toHaveLength(4);
    expect(t.banned).not.toContain('풍경');
  });

  it('좌표를 직접 넣으면 소재지에 manual 로 찍히고, 시연 저장본에 함께 담긴다', async () => {
    const bookId = (await call('POST', '/api/books', { title: '신포시장 답사', category: '건축' })).json().book.id;
    expect((await call('PUT', `/api/books/${bookId}/geo`, { text: '서울' })).statusCode).toBe(400);
    const r = (await call('PUT', `/api/books/${bookId}/geo`, { text: '126.7052, 37.4563' })).json();
    expect(r.book.geo).toEqual({ lat: 37.4563, lng: 126.7052 });
    expect((await call('GET', '/api/places')).json().places).toEqual([expect.objectContaining({ bookId, source: 'manual', lat: 37.4563, lng: 126.7052 })]);

    await call('POST', '/api/training/banned', { word: '풍경' });
    saveSnapshot(db, dataDir);
    await call('PUT', `/api/books/${bookId}/geo`, { clear: true });
    await call('POST', '/api/training/reset');
    expect((await call('GET', '/api/places')).json().places).toEqual([]);
    resetFromSnapshot(db, dataDir);
    expect((await call('GET', '/api/places')).json().places).toHaveLength(1);
    expect((await call('GET', '/api/training')).json().banned).toContain('풍경');
  });

  it('녹음 음성(webm)을 받아 붙이고, 빈 녹음은 거절한다', async () => {
    const bookId = (await call('POST', '/api/books', { title: '녹음 시험', category: '건축' })).json().book.id;
    const send = (bytes: Buffer, filename: string, type: string) => {
      const boundary = '----fa12';
      const body = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`),
        bytes,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      return app.inject({ method: 'POST', url: `/api/books/${bookId}/audio`, payload: body, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } });
    };
    const ok = await send(Buffer.from('fake-opus-bytes'), 'recording', 'audio/webm;codecs=opus');
    expect(ok.statusCode).toBe(200);
    expect(ok.json().book.audioKey).toBe(`audio/${bookId}/recording.webm`);
    expect((await send(Buffer.alloc(0), 'empty.webm', 'audio/webm')).statusCode).toBe(400);
    expect((await call('POST', '/api/airdrop-intake', {})).statusCode).toBe(404);
  });
});
