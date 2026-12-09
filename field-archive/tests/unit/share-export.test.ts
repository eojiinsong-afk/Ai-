/** 6단계: 공유 PDF 창구 — 실제로 PDF 를 만들어 다시 열어 본다 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProviderStatus, VisionProvider, VisionResponse } from '../../src/server/ai/provider';
import { buildApp } from '../../src/server/app';
import { parseConfig } from '../../src/server/config';
import { type Db, openDb } from '../../src/server/db/db';
import { ensureDataDir } from '../../src/server/data-dir';
import { EventBus } from '../../src/server/events/bus';
import { AnalysisQueue } from '../../src/server/queue/worker';
import { VocabularyStore } from '../../src/server/vocab/vocabulary';

/** 가짜 AI: 파일 이름에 cap 이 있으면 작품 캡션 */
class FakeAi implements VisionProvider {
  readonly name = 'fake';
  readonly model = 'fake-vl';
  nextName = '';
  async analyze(): Promise<VisionResponse> {
    const cap = this.nextName.includes('cap');
    return {
      text: JSON.stringify({
        domain: cap ? '전시' : '건축',
        ocr_text: cap ? '김수근\n모형, 1971' : '',
        title: cap ? '김수근, 공간 사옥 모형 (1971)' : `${this.nextName} 계단`,
        standard_tags: cap ? ['작품캡션'] : ['계단실', '노출콘크리트'],
        extra_tags: [],
        description: '빛과 재료가 만드는 장면.',
      }),
      stats: { totalMs: 1, loadMs: 0, promptTokens: 1, outputTokens: 1 },
    };
  }
  async status(): Promise<ProviderStatus> {
    return { state: 'ready', message: '', model: this.model, version: '0', loaded: true, loadedUntil: null };
  }
  async warmup() {
    return 1;
  }
}

let dataDir: string;
let db: Db;
let app: FastifyInstance;
let queue: AnalysisQueue;
const revealed: string[] = [];

beforeEach(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fa-export-'));
  const config = parseConfig({ DATA_DIR: dataDir, HEIC_DECODER: 'libheif' });
  ensureDataDir(dataDir);
  db = openDb(dataDir);
  const vocabStore = new VocabularyStore(dataDir);
  const ai = new FakeAi();
  const bus = new EventBus();
  queue = new AnalysisQueue({ db, dataDir, vocab: () => vocabStore.vocabulary, provider: ai, analyzeOptions: { analyzeMaxPx: 128, analyzeMaxPxText: 128 }, pairingWindowSec: 120, recheckMs: 20 });
  queue.on((e) => {
    if (e.type === 'started') ai.nextName = e.filename;
  });
  revealed.length = 0;
  app = await buildApp({ config, db, vocabStore, provider: ai, queue, bus }, { serveWeb: false, reveal: async (f) => void revealed.push(f) });
});
afterEach(async () => {
  await queue.stop();
  await app.close();
  db.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

let seed = 0;
const jpeg = (at: string) => {
  seed++;
  return sharp({ create: { width: 60, height: 40, channels: 3, background: { r: (seed * 41) % 256, g: (seed * 87) % 256, b: 90 } } })
    .jpeg()
    .withExif({ IFD2: { DateTimeOriginal: at } })
    .toBuffer();
};
async function upload(bookId: string, name: string, bytes: Buffer) {
  const boundary = `----fa${Math.random().toString(16).slice(2)}`;
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
    bytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return (await app.inject({ method: 'POST', url: `/api/books/${bookId}/photos`, payload, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } })).json();
}
const post = (url: string, payload?: object) => app.inject({ method: 'POST', url, payload: payload ?? {} });
const pageCount = async (url: string) => (await PDFDocument.load((await app.inject({ method: 'GET', url })).rawPayload)).getPageCount();

async function seedTwoRecords() {
  const a = (await post('/api/books', { title: '김수근 전', visitYm: '2026.04', category: '전시' })).json().book;
  const b = (await post('/api/books', { title: '공간 사옥', visitYm: '2026.05', category: '건축' })).json().book;
  queue.start();
  const art = await upload(a.id, 'art.jpg', await jpeg('2026:04:01 10:00:00'));
  await upload(a.id, 'cap.jpg', await jpeg('2026:04:01 10:00:30'));
  const others = [];
  for (let i = 0; i < 3; i++) others.push(await upload(b.id, `b${i}.jpg`, await jpeg(`2026:05:02 1${i}:00:00`)));
  await queue.whenIdle();
  return { a, b, art: art.photo.id as string, bIds: others.map((o) => o.photo.id as string) };
}

describe('공유 PDF', () => {
  it('한 곳이면 표지 → 서지 카드 → 도판 페이지, data/exports 에 저장되고 열어 볼 수 있다', async () => {
    const { bIds } = await seedTwoRecords();
    const res = await post('/api/exports', { photoIds: bIds, title: '', perPage: 2 });
    expect(res.statusCode).toBe(200);
    const r = res.json();
    expect(r).toMatchObject({ pages: 4, records: 1, tracks: 3, title: '공간 사옥', missing: [] }); // 요약 1 + 도판 2장씩 2 + 필름 1
    expect(r.file).toMatch(/^\d{4}-\d{2}-\d{2}_공간사옥\.pdf$/);
    expect(fs.existsSync(path.join(dataDir, 'exports', r.file))).toBe(true);
    const got = await app.inject({ method: 'GET', url: r.url });
    expect(got.headers['content-type']).toBe('application/pdf');
    expect(got.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    expect(await pageCount(r.url)).toBe(4);
    const dl = await app.inject({ method: 'GET', url: `${r.url}?download=1` });
    expect(dl.headers['content-disposition']).toMatch(/^attachment; filename=".+\.pdf"; filename\*=UTF-8''/);
  });

  it('여러 곳이어도 요약·도판·필름 순서, 지워진 사진은 빼고 알려 준다, 같은 이름은 -2', async () => {
    const { art, bIds } = await seedTwoRecords();
    const body = { photoIds: [art, ...bIds, art, 'p_gone'], title: '계단 · 모형 — 김수근 전 외 1곳', keywords: ['계단', '모형'], perPage: 4, theme: 'dark' };
    const r = (await post('/api/exports', body)).json();
    expect(r).toMatchObject({ records: 2, tracks: 4, missing: ['p_gone'] });
    expect(r.pages).toBe(1 + 2 + 1); // 요약 · 도판 4장(한 페이지 2장) · 필름 밀착 인화 (perPage·theme 는 무시: 늘 A4 2장 흑백)
    expect(await pageCount(r.url)).toBe(r.pages);
    const again = (await post('/api/exports', body)).json();
    expect(again.file).toBe(r.file.replace(/\.pdf$/, '-2.pdf'));
  });

  it('17단계: A4 가로를 고르면 모든 쪽이 가로 (842×595), 안 고르면 세로 그대로', async () => {
    const { bIds } = await seedTwoRecords();
    const sizes = async (url: string) => (await PDFDocument.load((await app.inject({ method: 'GET', url })).rawPayload)).getPages().map((p) => p.getSize());
    const land = (await post('/api/exports', { photoIds: bIds, title: '가로', orientation: 'landscape' })).json();
    expect(land).toMatchObject({ orientation: 'landscape', pages: 4 }); // 도판 수·쪽 수는 세로와 같다 (한 쪽 2장)
    for (const s of await sizes(land.url)) expect([Math.round(s.width), Math.round(s.height)]).toEqual([842, 595]);
    const port = (await post('/api/exports', { photoIds: bIds, title: '세로', orientation: 'sideways' })).json();
    expect(port.orientation).toBe('portrait');
    for (const s of await sizes(port.url)) expect([Math.round(s.width), Math.round(s.height)]).toEqual([595, 842]);
  });

  it('잘못된 요청은 한국어로 거절한다', async () => {
    expect((await post('/api/exports', { photoIds: [] })).json().error).toContain('트레이');
    expect((await post('/api/exports', { photoIds: ['p_none'] })).statusCode).toBe(400);
  });

  it('Finder 에서 보기: exports 안의 PDF 만', async () => {
    const { bIds } = await seedTwoRecords();
    const r = (await post('/api/exports', { photoIds: bIds })).json();
    expect((await post(`/api/exports/${encodeURIComponent(r.file)}/reveal`)).json()).toEqual({ ok: true });
    expect(revealed).toEqual([path.join(dataDir, 'exports', r.file)]);
    expect((await post(`/api/exports/${encodeURIComponent('../archive.sqlite')}/reveal`)).statusCode).toBe(400);
    expect((await post('/api/exports/none.pdf/reveal')).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/exports/..%2Farchive.sqlite' })).statusCode).toBe(400);
    expect(revealed.length).toBe(1);
  });
});
