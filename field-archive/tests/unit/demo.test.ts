/** 8단계: 시연 저장·되돌리기 — 분석 중에 눌러도 안전한지 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProviderStatus, VisionProvider, VisionRequest, VisionResponse } from '../../src/server/ai/provider';
import { buildApp } from '../../src/server/app';
import { parseConfig } from '../../src/server/config';
import { ensureDataDir } from '../../src/server/data-dir';
import { type Db, openDb } from '../../src/server/db/db';
import { beforeResetInfo, resetFromSnapshot, saveSnapshot, snapshotInfo } from '../../src/server/demo/snapshot';
import { EventBus, type LiveEvent } from '../../src/server/events/bus';
import { AnalysisQueue } from '../../src/server/queue/worker';
import { VocabularyStore } from '../../src/server/vocab/vocabulary';
import { screenPrefKeys } from '../../src/web/lib/demo';

/** 느린 가짜 AI: release() 전까지 끝나지 않는다. 진짜 Gemini 연결처럼 멈추라는 신호를 받으면 끊긴다 */
class SlowAi implements VisionProvider {
  readonly name = 'slow';
  readonly model = 'slow-vl';
  calls = 0;
  /** true 면 바로 답한다 */
  auto = false;
  private releases: Array<() => void> = [];
  release(all = false) {
    if (all) this.auto = true;
    for (const r of this.releases.splice(0)) r();
  }
  analyze(_req: VisionRequest, signal?: AbortSignal): Promise<VisionResponse> {
    this.calls++;
    return new Promise((resolve, reject) => {
      const answer = () =>
        resolve({
          text: JSON.stringify({ domain: '건축', ocr_text: '', title: '계단', standard_tags: ['계단실'], extra_tags: [], description: '' }),
          stats: { totalMs: 1, loadMs: 0, promptTokens: 1, outputTokens: 1 },
        });
      if (this.auto) return answer();
      this.releases.push(answer);
      signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    });
  }
  async status(): Promise<ProviderStatus> {
    return { state: 'ready', message: '준비됨', model: this.model, version: '0.12', loaded: true, loadedUntil: null };
  }
  async warmup() {
    return 1;
  }
}

let dataDir: string;
let db: Db;
let app: FastifyInstance;
let queue: AnalysisQueue;
let ai: SlowAi;
let vocabStore: VocabularyStore;
let events: LiveEvent[];

beforeEach(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fa-demo-'));
  const config = parseConfig({ DATA_DIR: dataDir, HEIC_DECODER: 'libheif' });
  ensureDataDir(dataDir);
  db = openDb(dataDir);
  vocabStore = new VocabularyStore(dataDir);
  ai = new SlowAi();
  const bus = new EventBus();
  events = [];
  bus.on((e) => events.push(e));
  queue = new AnalysisQueue({ db, dataDir, vocab: () => vocabStore.vocabulary, provider: ai, analyzeOptions: { analyzeMaxPx: 64, analyzeMaxPxText: 64 }, pairingWindowSec: 120, recheckMs: 20 });
  app = await buildApp({ config, db, vocabStore, provider: ai, queue, bus }, { serveWeb: false, demo: { drainMs: 2000, stopMs: 300 } });
});
afterEach(async () => {
  ai.release(true);
  await queue.stop();
  await app.close();
  db.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

let seed = 0;
const jpeg = () => {
  seed++;
  return sharp({ create: { width: 32, height: 24, channels: 3, background: { r: (seed * 53) % 256, g: (seed * 17) % 256, b: 90 } } }).jpeg().toBuffer();
};
async function upload(bookId: string, name: string) {
  const boundary = '----fa' + Math.random().toString(16).slice(2);
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
    await jpeg(),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return (await app.inject({ method: 'POST', url: `/api/books/${bookId}/photos`, payload: body, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } })).json();
}
const post = (url: string, payload: object = {}) => app.inject({ method: 'POST', url, payload });
const titles = async () => ((await app.inject({ method: 'GET', url: '/api/books' })).json().books as Array<{ title: string }>).map((b) => b.title).sort();
const files = (sub: string) => fs.readdirSync(path.join(dataDir, sub), { recursive: true }).map(String).filter((f) => /\.\w+$/.test(f)).sort();
const until = async (ok: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error('기다리다 시간 초과');
    await new Promise((r) => setTimeout(r, 10));
  }
};

describe('저장하고 되돌리기', () => {
  it('저장본이 없으면 버튼을 숨기도록 null, 되돌리기는 404', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/demo' })).json()).toMatchObject({ snapshot: null, beforeReset: null, busy: null });
    expect((await post('/api/demo/reset')).statusCode).toBe(404);
  });

  it('레코드·사진 파일·단어장·검색 색인까지 저장본 그대로 돌아가고, 직전 상태는 되살릴 수 있다', async () => {
    const { book } = (await post('/api/books', { title: '공간 사옥' })).json();
    await upload(book.id, 'A.JPG');
    // 분석까지 끝난 사진 (태그가 붙어 있음)
    ai.auto = true;
    queue.start();
    await queue.whenIdle();
    await queue.stop();
    const tagsOf = async () => (await app.inject({ method: 'GET', url: `/api/books/${book.id}` })).json().photos[0].tags;
    expect(await tagsOf()).toEqual(['계단실']);
    const saved = (await post('/api/demo/save')).json().snapshot;
    expect(saved).toMatchObject({ records: 1, photos: 1, pending: 0 });
    const before = { images: files('images'), thumbs: files('thumbs') };

    // 시연 중에 이것저것 바꾼다
    const { book: other } = (await post('/api/books', { title: '시연 중 만든 레코드' })).json();
    await upload(other.id, 'B.JPG');
    await app.inject({ method: 'PATCH', url: `/api/books/${book.id}`, payload: { title: '이름 바꿈' } });
    vocabStore.addWord('시연단어', '건축');
    expect(files('images')).toHaveLength(2);

    const r = (await post('/api/demo/reset')).json();
    expect(r.restored).toMatchObject({ records: 1, photos: 1 });
    expect(await titles()).toEqual(['공간 사옥']);
    expect(await tagsOf()).toEqual(['계단실']); // 태그 표도 그대로 (겹쳐 들어가지 않음)
    expect({ images: files('images'), thumbs: files('thumbs') }).toEqual(before);
    expect(vocabStore.vocabulary.canonical('시연단어')).toBeNull(); // 단어장도 다시 읽었다
    // 검색 색인도 저장본 기준 (바꾼 이름·새 레코드로는 안 찾아진다)
    const search = async (q: string) => (await app.inject({ method: 'GET', url: `/api/search?q=${encodeURIComponent(q)}` })).json().items.length;
    expect(await search('공간 사옥')).toBe(1);
    expect(await search('이름 바꿈')).toBe(0);
    expect(events.some((e) => e.type === 'demo-reset')).toBe(true);
    expect(beforeResetInfo(dataDir)).toMatchObject({ records: 2, photos: 2 });

    // 잘못 눌렀을 때: 직전 상태로 되살리기
    const u = (await post('/api/demo/reset', { undo: true })).json();
    expect(u.restored).toMatchObject({ records: 2, photos: 2 });
    expect(await titles()).toEqual(['시연 중 만든 레코드', '이름 바꿈']);
    expect(files('images')).toHaveLength(2);
    expect(vocabStore.vocabulary.canonical('시연단어')).toBe('시연단어');
    expect(snapshotInfo(dataDir)).toMatchObject({ records: 1 }); // 저장본은 그대로
  });
});

describe('분석 중에 RESET DEMO', () => {
  it('분석을 먼저 멈추고 되돌린 뒤, 대기열을 다시 켠다 (DB 잠김 없음)', async () => {
    const { book } = (await post('/api/books', { title: '세운상가' })).json();
    await upload(book.id, 'S1.JPG');
    (await post('/api/demo/save')).json(); // 사진 1장 '분석 대기' 상태로 저장

    queue.start();
    const { photo: extra } = await upload(book.id, 'S2.JPG'); // 시연 중 올린 사진
    await until(() => queue.currentPhotoId !== null); // AI 가 분석 중 (끝나지 않음)
    const analyzing = queue.currentPhotoId;

    const res = await post('/api/demo/reset');
    expect(res.statusCode).toBe(200);
    expect(res.json().stoppedAnalysis).toBe(analyzing);

    // 저장본 상태: 사진 1장, 대기 중이었으니 다시 분석된다
    const detail = (await app.inject({ method: 'GET', url: `/api/books/${book.id}` })).json();
    expect(detail.photos.map((p: { id: string }) => p.id)).not.toContain(extra.id);
    expect(detail.photos).toHaveLength(1);
    await until(() => queue.state === 'running' && queue.currentPhotoId === detail.photos[0].id);
    ai.release(true);
    await queue.whenIdle();
    const after = (await app.inject({ method: 'GET', url: `/api/books/${book.id}` })).json();
    expect(after.photos[0].analysisStatus).toBe('done');
    // DB 가 잠기지 않았다: 바로 쓸 수 있다
    expect((await post('/api/books', { title: '되돌린 뒤 새 레코드' })).statusCode).toBe(200);
  });

  it('분석이 제때 멈추지 않으면 아무것도 바꾸지 않고 알려 주며, 그동안 바꾸기 요청은 잠시 막는다', async () => {
    const { book } = (await post('/api/books', { title: '경복궁' })).json();
    await upload(book.id, 'G1.JPG');
    (await post('/api/demo/save')).json();
    await post('/api/books', { title: '남겨야 할 레코드' });
    queue.start();
    await until(() => queue.currentPhotoId !== null);
    // 분석이 늦게 멈추는 상황을 흉내: 멈추기가 1초 걸린다 (되돌리기는 0.3초까지만 기다림)
    const realStop = queue.stop.bind(queue);
    queue.stop = () => new Promise<void>((r) => setTimeout(r, 1000)).then(realStop);

    const pending = Promise.resolve(post('/api/demo/reset')); // inject 는 기다려야 출발한다
    await new Promise((r) => setTimeout(r, 50));
    const blocked = await post('/api/books', { title: '되돌리는 중' });
    expect(blocked.statusCode).toBe(503);
    expect(blocked.json().error).toContain('되돌리는 중');

    const res = await pending;
    expect(res.statusCode).toBe(503);
    expect(res.json().error).toContain('AI 분석이 멈추지 않아');
    expect(await titles()).toEqual(['경복궁', '남겨야 할 레코드']); // 그대로
    expect(beforeResetInfo(dataDir)).toBeNull();

    // 늦게라도 멈추면 대기열은 원래대로 다시 돈다, 문도 다시 열린다
    ai.release(true);
    await until(() => queue.state !== 'stopped', 3000);
    queue.stop = realStop;
    expect((await post('/api/books', { title: '이제 됨' })).statusCode).toBe(200);
  });
});

describe('서버 없이 (명령줄)', () => {
  it('저장본이 없으면 한국어로 알려 주고, 되살릴 상태가 없을 때도 마찬가지', () => {
    expect(() => resetFromSnapshot(db, dataDir)).toThrow('시연 저장본이 없습니다');
    expect(() => resetFromSnapshot(db, dataDir, { undo: true })).toThrow('되살릴 이전 상태가 없습니다');
  });

  it('서버가 꺼져 있을 때도 저장 → 되돌리기, 분석 중이던 사진은 다음 시작 때 다시 분석된다', () => {
    db.exec("INSERT INTO books (id, title, visit_ym, category, created_at, updated_at) VALUES ('b1', '저장할 레코드', NULL, '건축', 't', 't')");
    saveSnapshot(db, dataDir);
    db.exec("INSERT INTO books (id, title, visit_ym, category, created_at, updated_at) VALUES ('b2', '지워질 레코드', NULL, '건축', 't', 't')");
    const r = resetFromSnapshot(db, dataDir);
    expect(r).toMatchObject({ restored: { records: 1 }, backup: { records: 2 } });
    expect((db.prepare('SELECT title FROM books').all() as Array<{ title: string }>).map((b) => b.title)).toEqual(['저장할 레코드']);
    expect(fs.readdirSync(path.join(dataDir, 'demo-snapshot')).filter((n) => n.startsWith('.'))).toEqual([]); // 임시 폴더가 남지 않는다
  });
});

describe('화면 설정 지우기', () => {
  it("이 앱이 기억한 'far.' 열쇠만 지운다", () => {
    expect(screenPrefKeys(['far.tray', 'far.map.domain', 'far.crate.view', 'other', 'far.demo.notice', 'far.layout', 'far.sound', 'far.bgm'])).toEqual(['far.tray', 'far.map.domain', 'far.crate.view']);
  });
});
