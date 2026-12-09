import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analyzeOptionsFrom, createProvider } from '../../src/server/ai';
import { buildDossierPrompt, normalizeClassName } from '../../src/server/archivist/catalog';
import { buildApp } from '../../src/server/app';
import { parseConfig } from '../../src/server/config';
import { type Db, openDb } from '../../src/server/db/db';
import { ensureDataDir } from '../../src/server/data-dir';
import { EventBus, type LiveEvent } from '../../src/server/events/bus';
import { AnalysisQueue } from '../../src/server/queue/worker';
import { VocabularyStore } from '../../src/server/vocab/vocabulary';

const PROGRAMS = ['시장', '전통시장', '복합문화공간', '생활체육센터', '도서관'];

describe('17단계: 분류 인식 넓히기', () => {
  it('여러 개를 나열하면 첫째가 대표, 긴 이름도 그대로 새 분류', () => {
    expect(normalizeClassName('복합문화공간, 시장', ['시장'], PROGRAMS)).toBe('복합문화공간');
    expect(normalizeClassName('복합문화공간', [], [])).toBe('복합문화공간');
    expect(normalizeClassName('540.생활체육센터', [], PROGRAMS)).toBe('생활체육센터');
    expect(normalizeClassName('공공청사 및 광장', [], [])).toBe('공공청사');
    expect(normalizeClassName('버스터미널 / 시장', [], [])).toBe('버스터미널');
  });

  it('기존 분류와 같거나 "○○건축"만 다르면 기존 것, 앞 글자만 같다고 억지로 합치지 않는다', () => {
    expect(normalizeClassName('시장', ['시장'])).toBe('시장');
    expect(normalizeClassName('시장 건축물', ['시장'])).toBe('시장');
    expect(normalizeClassName('시장골목', ['시장'])).toBe('시장골목');
    expect(normalizeClassName('전통시장', ['시장'], PROGRAMS)).toBe('전통시장');
  });

  it('8글자를 넘으면 그 안의 프로그램 이름, 없으면 앞 8글자 · 한글이 없으면 기타', () => {
    expect(normalizeClassName('옛산업단지재생복합문화공간', [], PROGRAMS)).toBe('복합문화공간');
    expect(normalizeClassName('가나다라마바사아자차', [], [])).toBe('가나다라마바사아');
    expect(normalizeClassName('A', [], [])).toBe('기타');
  });

  it('지시문: 새 분류를 만들어도 되고, 나열하지 말라고 알린다', () => {
    const p = buildDossierPrompt({ title: 't', visitYm: null, region: null, gps: null, classes: ['시장'], memo: '', hasAudio: false, plates: [], corrections: [] } as never);
    expect(p.system).toContain('새 분류를 만든다');
    expect(p.system).toContain('복합문화공간');
    expect(p.system).toContain('나열하지 말고');
  });
});

describe('17단계: 분류 직접 고르기', () => {
  let dataDir: string;
  let db: Db;
  let app: FastifyInstance;
  let queue: AnalysisQueue;
  let events: LiveEvent[];
  beforeEach(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fa-class-'));
    const config = parseConfig({ DATA_DIR: dataDir, HEIC_DECODER: 'libheif' });
    ensureDataDir(dataDir);
    db = openDb(dataDir);
    const vocabStore = new VocabularyStore(dataDir);
    const provider = createProvider(config);
    const bus = new EventBus();
    events = [];
    bus.on((e) => events.push(e));
    queue = new AnalysisQueue({ db, dataDir, vocab: () => vocabStore.vocabulary, provider, analyzeOptions: analyzeOptionsFrom(config), pairingWindowSec: 120, recheckMs: 60_000 });
    app = await buildApp({ config, db, vocabStore, provider, queue, bus }, { serveWeb: false });
  });
  afterEach(async () => {
    await queue.stop();
    await app.close();
    db.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('새 이름이면 분류를 등재하고 청구기호를 새로 받는다 · 잠가 둔다', async () => {
    const { book } = (await app.inject({ method: 'POST', url: '/api/books', payload: { title: '문화비축기지', visitYm: '2026.11' } })).json();
    const r = await app.inject({ method: 'PUT', url: `/api/books/${book.id}/class`, payload: { name: '복합문화공간, 시장' } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ newClass: '복합문화공간', book: { className: '복합문화공간', callNumber: '540.복합문화공간-2611-01' } });
    expect(events).toContainEqual({ type: 'class-registered', name: '복합문화공간', callNumber: '540.복합문화공간-2611-01', bookId: book.id });
    expect((db.prepare('SELECT class_locked AS l FROM books WHERE id = ?').get(book.id) as { l: number }).l).toBe(1);
    const cat = (await app.inject({ method: 'GET', url: '/api/catalog' })).json();
    expect(cat.classes.map((c: { name: string }) => c.name)).toContain('복합문화공간');
    // 같은 분류를 다시 고르면 번호는 그대로
    const again = (await app.inject({ method: 'PUT', url: `/api/books/${book.id}/class`, payload: { name: '복합문화공간' } })).json();
    expect(again).toMatchObject({ newClass: null, book: { callNumber: '540.복합문화공간-2611-01' } });
  });

  it('한글이 없거나 형식이 틀리면 거절', async () => {
    const { book } = (await app.inject({ method: 'POST', url: '/api/books', payload: { title: 'x' } })).json();
    expect((await app.inject({ method: 'PUT', url: `/api/books/${book.id}/class`, payload: { name: 'abc' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PUT', url: `/api/books/${book.id}/class`, payload: { name: 3 } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PUT', url: '/api/books/nope/class', payload: { name: '시장' } })).statusCode).toBe(404);
  });

  it('낱장 검색: 문헌철 이름이 맞아도 통째로가 아니라, 키워드가 붙은 사진만', async () => {
    const { book } = (await app.inject({ method: 'POST', url: '/api/books', payload: { title: '셔터 골목 답사' } })).json();
    const ids: string[] = [];
    for (const color of ['#a85', '#58a']) {
      const bytes = await sharp({ create: { width: 40, height: 30, channels: 3, background: color } }).jpeg().toBuffer();
      const boundary = '----fa' + Math.random().toString(16).slice(2);
      const body = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${color.slice(1)}.jpg"\r\nContent-Type: application/octet-stream\r\n\r\n`),
        bytes,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      const r = await app.inject({ method: 'POST', url: `/api/books/${book.id}/photos`, payload: body, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } });
      ids.push(r.json().photo.id);
    }
    await app.inject({ method: 'PATCH', url: `/api/photos/${ids[1]}/plate`, payload: { caption: '1층 상가', details: ['셔터', '간판'] } });
    const r = (await app.inject({ method: 'GET', url: `/api/plates/search?q=${encodeURIComponent('셔터')}` })).json();
    expect(r.total).toBe(1);
    expect(r.items[0]).toMatchObject({ photo: { id: ids[1] }, matched: ['셔터'], rank: 0 });
    expect((await app.inject({ method: 'GET', url: `/api/plates/search?q=${encodeURIComponent('셔터 간판')}` })).json().total).toBe(1);
    expect((await app.inject({ method: 'GET', url: `/api/plates/search?q=${encodeURIComponent('셔터 난간')}` })).json().total).toBe(0);
    expect((await app.inject({ method: 'GET', url: '/api/plates/search?q=' })).json()).toEqual({ items: [], total: 0, terms: [] });
  });
});
