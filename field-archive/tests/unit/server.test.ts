/** 2단계: 웹 서버 창구 — 실제 포트 없이 요청을 보내 확인한다 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProviderStatus, VisionProvider, VisionRequest, VisionResponse } from '../../src/server/ai/provider';
import { buildApp } from '../../src/server/app';
import { parseConfig } from '../../src/server/config';
import { type Db, openDb } from '../../src/server/db/db';
import { ensureDataDir } from '../../src/server/data-dir';
import { EventBus, type LiveEvent } from '../../src/server/events/bus';
import { AnalysisQueue } from '../../src/server/queue/worker';
import { VocabularyStore } from '../../src/server/vocab/vocabulary';

/** 가짜 AI: 파일 이름에 cap 이 있으면 캡션, 아니면 건축 사진 */
class FakeAi implements VisionProvider {
  readonly name = 'fake';
  readonly model = 'fake-vl';
  nextName = '';
  calls = 0;
  async analyze(_req: VisionRequest): Promise<VisionResponse> {
    this.calls++;
    const isCap = this.nextName.includes('cap');
    return {
      text: JSON.stringify({
        domain: isCap ? '전시' : '건축',
        ocr_text: isCap ? '김수근\n모형, 1971' : '',
        title: isCap ? '김수근, 모형 (1971)' : `${this.nextName} 계단`,
        standard_tags: isCap ? ['작품캡션'] : ['계단실', '노출콘크리트'],
        extra_tags: isCap ? [] : ['브루탈리즘'],
        description: '',
      }),
      stats: { totalMs: 1, loadMs: 0, promptTokens: 1, outputTokens: 1 },
    };
  }
  async status(): Promise<ProviderStatus> {
    return { state: 'ready', message: '준비됨', model: this.model, version: '0.12', loaded: true, loadedUntil: null };
  }
  async warmup() {
    return 7;
  }
}

let dataDir: string;
let db: Db;
let app: FastifyInstance;
let queue: AnalysisQueue;
let bus: EventBus;
let ai: FakeAi;
let events: LiveEvent[];

beforeEach(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fa-server-'));
  const config = parseConfig({ DATA_DIR: dataDir, HEIC_DECODER: 'libheif' });
  ensureDataDir(dataDir);
  db = openDb(dataDir);
  const vocabStore = new VocabularyStore(dataDir);
  ai = new FakeAi();
  bus = new EventBus();
  queue = new AnalysisQueue({
    db,
    dataDir,
    vocab: () => vocabStore.vocabulary,
    provider: ai,
    analyzeOptions: { analyzeMaxPx: 128, analyzeMaxPxText: 128 },
    pairingWindowSec: 120,
    recheckMs: 20,
  });
  queue.on((e) => {
    if (e.type === 'started') ai.nextName = e.filename;
  });
  events = [];
  bus.on((e) => events.push(e));
  app = await buildApp({ config, db, vocabStore, provider: ai, queue, bus }, { serveWeb: false });
});
afterEach(async () => {
  await queue.stop();
  await app.close();
  db.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

let seed = 0;
async function jpeg(capturedAt?: string) {
  seed++;
  let img = sharp({ create: { width: 40, height: 30, channels: 3, background: { r: (seed * 41) % 256, g: (seed * 87) % 256, b: (seed * 13) % 256 } } }).jpeg();
  if (capturedAt) img = img.withExif({ IFD2: { DateTimeOriginal: capturedAt } });
  return img.toBuffer();
}

/** 사진 한 장을 multipart 로 올린다 */
async function upload(bookId: string, name: string, bytes: Buffer) {
  const boundary = '----fa' + Math.random().toString(16).slice(2);
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${encodeURIComponent(name)}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
    bytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const res = await app.inject({ method: 'POST', url: `/api/books/${bookId}/photos`, payload: body, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } });
  return res.json();
}

const post = (url: string, payload?: object) => app.inject({ method: 'POST', url, payload: payload ?? {} });

describe('책 만들기', () => {
  it('폴더 이름에서 책 이름·연월·분야를 읽고, 같은 폴더를 다시 놓으면 같은 책을 쓴다', async () => {
    const a = (await post('/api/books', { folderName: '202604_김수근 전시' })).json();
    expect(a.created).toBe(true);
    expect(a.book).toMatchObject({ title: '김수근 전시', visitYm: '2026.04', category: '전시' });
    const b = (await post('/api/books', { folderName: '202604_김수근 전시' })).json();
    expect(b).toMatchObject({ created: false, book: { id: a.book.id } });
    const c = (await post('/api/books', { folderName: '2026.03 경복궁' })).json();
    expect(c.book.category).toBe('건축');
    expect(events.filter((e) => e.type === 'books-changed')).toHaveLength(2);
  });

  it('이름이 비면 한국어로 거절한다', async () => {
    const r = await post('/api/books', { title: '  ' });
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toContain('책 이름');
    const bad = await post('/api/books', { title: '경복궁', visitYm: '2026-3' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toContain('방문 연월');
  });

  it('없는 책은 404', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/books/nope' });
    expect(r.statusCode).toBe(404);
    expect(r.json().error).toContain('책');
  });
});

describe('사진 올리기와 분석', () => {
  it('올리면 저장되고, 대기열이 분석해서 태그가 채워진다', async () => {
    const { book } = (await post('/api/books', { title: '경복궁' })).json();
    queue.start();
    const r = await upload(book.id, 'IMG_0001.JPG', await jpeg('2026:03:14 10:00:00'));
    expect(r.status).toBe('added');
    expect(events.some((e) => e.type === 'photo-added')).toBe(true);
    await queue.whenIdle();

    const detail = (await app.inject({ method: 'GET', url: `/api/books/${book.id}` })).json();
    // 연월이 없던 책은 첫 사진 촬영 날짜로 채운다
    expect(detail.book.visitYm).toBe('2026.03');
    expect(detail.photos[0]).toMatchObject({ analysisStatus: 'done', tags: ['계단실', '노출콘크리트'], extraTags: ['브루탈리즘'], edited: false });
    expect(events.some((e) => e.type === 'queue' && e.event.type === 'done')).toBe(true);

    // 썸네일은 /files/thumbs/ 로 받을 수 있다
    const thumb = await app.inject({ method: 'GET', url: `/files/${detail.photos[0].thumbKey}` });
    expect(thumb.statusCode).toBe(200);
    expect(thumb.headers['content-type']).toContain('image/webp');
  });

  it('같은 사진을 또 올리면 중복으로 알려 주고, 사진이 아닌 파일은 건너뛴다', async () => {
    const { book } = (await post('/api/books', { title: '경복궁' })).json();
    const bytes = await jpeg();
    expect((await upload(book.id, 'a.jpg', bytes)).status).toBe('added');
    const dup = await upload(book.id, 'b.jpg', bytes);
    expect(dup).toMatchObject({ status: 'duplicate', message: "이미 '경복궁' 책에 있음" });
    const skip = await upload(book.id, 'clip.mov', Buffer.from('not a photo'));
    expect(skip.status).toBe('skipped');
  });

  it('data 폴더 밖의 파일은 열 수 없다', async () => {
    for (const url of ['/files/thumbs/../archive.sqlite', '/files/thumbs/..%2Farchive.sqlite', '/files/images/../../package.json']) {
      const r = await app.inject({ method: 'GET', url });
      expect(r.statusCode, url).not.toBe(200);
    }
  });
});

describe('태그 1클릭 고치기와 다시 분석', () => {
  async function analyzedPhoto() {
    const { book } = (await post('/api/books', { title: '경복궁', visitYm: '2026.03' })).json();
    queue.start();
    const r = await upload(book.id, 'IMG_1.JPG', await jpeg());
    await queue.whenIdle();
    return { bookId: book.id as string, photoId: r.photo.id as string };
  }

  it('동의어는 표준 태그로, 모르는 말은 보조 태그로 붙고, 고친 사진은 표시된다', async () => {
    const { photoId } = await analyzedPhoto();
    let p = (await post(`/api/photos/${photoId}/tags`, { word: '나무' })).json().photo;
    expect(p.tags).toContain('목재');
    expect(p.edited).toBe(true);
    p = (await post(`/api/photos/${photoId}/tags`, { word: '곡선벽' })).json().photo;
    expect(p.extraTags).toContain('곡선벽');
    p = (await app.inject({ method: 'DELETE', url: `/api/photos/${photoId}/tags/${encodeURIComponent('계단실')}` })).json().photo;
    expect(p.tags).not.toContain('계단실');
    expect(events.filter((e) => e.type === 'photo-updated').length).toBe(3);
  });

  it('보조 태그를 단어장에 넣으면 표준 태그로 올라간다', async () => {
    const { photoId } = await analyzedPhoto();
    const r = (await post('/api/vocab', { word: '브루탈리즘', domain: '건축' })).json();
    expect(r).toMatchObject({ result: { status: 'added', tag: '브루탈리즘' }, promoted: 1 });
    const p = (await app.inject({ method: 'GET', url: `/api/photos/${photoId}` })).json().photo;
    expect(p.tags).toContain('브루탈리즘');
    expect(p.extraTags).not.toContain('브루탈리즘');
  });

  it('책 다시 분석: 손으로 고친 사진은 묻고 나서만 다시 분석한다', async () => {
    const { bookId, photoId } = await analyzedPhoto();
    await upload(bookId, 'IMG_2.JPG', await jpeg());
    await queue.whenIdle();
    await post(`/api/photos/${photoId}/tags`, { word: '천창' });
    // 분야 바꾸기
    const patched = (await app.inject({ method: 'PATCH', url: `/api/books/${bookId}`, payload: { category: '전시' } })).json();
    expect(patched.book.category).toBe('전시');
    await queue.stop(); // 대기 상태를 확인하기 위해 멈춘다
    const first = (await post(`/api/books/${bookId}/reanalyze`, { includeEdited: false })).json();
    expect(first).toEqual({ queued: 1, skippedEdited: 1 });
    const second = (await post(`/api/books/${bookId}/reanalyze`, { includeEdited: true })).json();
    expect(second).toEqual({ queued: 1, skippedEdited: 0 }); // 이미 대기 중인 사진은 빼고 고친 사진 1장
    queue.start();
    await queue.whenIdle();
    const p = (await app.inject({ method: 'GET', url: `/api/photos/${photoId}` })).json().photo;
    expect(p.edited).toBe(false);
  });

  it('사진 한 장 다시 분석, 지우기', async () => {
    const { bookId, photoId } = await analyzedPhoto();
    const r = (await post(`/api/photos/${photoId}/reanalyze`)).json();
    expect(r.queued).toBe(true);
    await queue.whenIdle();
    const del = await app.inject({ method: 'DELETE', url: `/api/photos/${photoId}` });
    expect(del.json()).toEqual({ ok: true });
    expect((await app.inject({ method: 'GET', url: `/api/books/${bookId}` })).json().photos).toHaveLength(0);
    expect((await app.inject({ method: 'GET', url: `/api/photos/${photoId}` })).statusCode).toBe(404);
  });
});

describe('작품-캡션 짝', () => {
  it('자동으로 짝짓고, 손으로 풀거나 되돌릴 수 있다', async () => {
    const { book } = (await post('/api/books', { title: '김수근 전', visitYm: '2026.04', category: '전시' })).json();
    queue.start();
    const art = await upload(book.id, 'art.jpg', await jpeg('2026:04:01 10:00:00'));
    await upload(book.id, 'cap.jpg', await jpeg('2026:04:01 10:00:30'));
    await queue.whenIdle();
    let d = (await app.inject({ method: 'GET', url: `/api/photos/${art.photo.id}` })).json();
    expect(d.caption.summary).toBe('김수근, 모형 (1971)');

    d = (await app.inject({ method: 'PUT', url: `/api/photos/${art.photo.id}/caption`, payload: { captionId: null } })).json();
    expect(d.photo).toMatchObject({ pairedCaptionPhotoId: null, pairingManual: true });
    d = (await app.inject({ method: 'DELETE', url: `/api/photos/${art.photo.id}/caption` })).json();
    expect(d.photo.pairingManual).toBe(false);
    expect(d.photo.pairedCaptionPhotoId).not.toBeNull();
  });
});

describe('검색·상태', () => {
  it('통합 검색: 동의어·태그 겹쳐 찾기·분야', async () => {
    const { book } = (await post('/api/books', { title: '경복궁', visitYm: '2026.03' })).json();
    queue.start();
    await upload(book.id, 'IMG_1.JPG', await jpeg());
    await queue.whenIdle();
    const s = (await app.inject({ method: 'GET', url: `/api/search?q=${encodeURIComponent('콘크리트')}` })).json();
    expect(s.total).toBe(1);
    expect(s.termTags).toEqual([{ term: '콘크리트', tag: '노출콘크리트' }]);
    const t = (await app.inject({ method: 'GET', url: `/api/search?tags=${encodeURIComponent('계단실,천창')}` })).json();
    expect(t.total).toBe(0);
    const d = (await app.inject({ method: 'GET', url: `/api/search?domain=${encodeURIComponent('전시')}` })).json();
    expect(d.total).toBe(0);
    const tags = (await app.inject({ method: 'GET', url: '/api/tags' })).json().tags;
    expect(tags.map((x: { tag: string }) => x.tag)).toContain('노출콘크리트');
  });

  it('상태: AI·대기열·사진 수', async () => {
    const s = (await app.inject({ method: 'GET', url: '/api/state' })).json();
    expect(s.ai.state).toBe('ready');
    expect(s.queue.state).toBe('stopped');
    expect(s.counts).toEqual({ pending: 0, processing: 0, done: 0, failed: 0 });
    expect((await post('/api/ai/warmup')).json()).toEqual({ ms: 7 });
  });

  it('실시간 소식(SSE): 연결하면 인사하고, 생긴 일을 바로 보낸다', async () => {
    await app.listen({ port: 0, host: '127.0.0.1' });
    const port = (app.server.address() as { port: number }).port;
    const got = await new Promise<string>((resolve, reject) => {
      const req = http.get({ port, path: '/api/events', host: '127.0.0.1' }, (res) => {
        expect(res.headers['content-type']).toContain('text/event-stream');
        let buf = '';
        res.on('data', (c: Buffer) => {
          buf += c.toString();
          if (buf.includes('"hello"') && !buf.includes('books-changed')) bus.emit({ type: 'books-changed' });
          if (buf.includes('books-changed')) {
            req.destroy();
            resolve(buf);
          }
        });
      });
      req.on('error', reject);
    });
    expect(got).toContain('data: {"type":"hello"}');
    expect(got).toContain('data: {"type":"books-changed"}');
    await new Promise((r) => setTimeout(r, 20));
    expect(bus.size).toBe(1); // 연결이 끊기면 듣기를 그만둔다 (남은 1개는 시험의 events 기록)
  });
});

describe('7단계: 지도 설정·동네 이름', () => {
  it('카카오 키가 없으면 빈 글자 + 분석 엔진을 알려 준다 (화면은 도식 지도판)', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/config' })).json()).toMatchObject({ kakaoJsKey: '', aiProvider: 'gemini', aiReady: true, kakaoKeySet: false });
    expect(parseConfig({ DATA_DIR: dataDir, VITE_KAKAO_JS_KEY: 'abc123' }).kakao.jsKey).toBe('abc123');
    expect(parseConfig({ DATA_DIR: dataDir, KAKAO_JS_KEY: 'old-name' }).kakao.jsKey).toBe('old-name');
  });

  it('동네 이름을 저장·지우고, 잘못된 형식은 한국어로 거절한다', async () => {
    const bookId = (await post('/api/books', { title: '공간 사옥' })).json().book.id;
    const patch = (payload: object) => app.inject({ method: 'PATCH', url: `/api/books/${bookId}`, payload });
    const addr = { region: ' 서울 종로구 원서동 ', lat: 37.5762, lng: 126.9879, source: 'kakao', at: '2026-12-05T00:00:00.000Z' };
    const ok = (await patch({ locationAddress: addr })).json();
    expect(ok.book.locationAddress).toMatchObject({ region: '서울 종로구 원서동', lat: 37.5762, lng: 126.9879, source: 'kakao' });
    // 다른 칸을 고쳐도 동네 이름은 그대로
    expect((await patch({ title: '공간 사옥 (아라리오)' })).json().book.locationAddress.region).toBe('서울 종로구 원서동');
    for (const bad of [{ ...addr, region: '' }, { ...addr, lat: 123 }, { ...addr, region: 'x'.repeat(121) }, 'hello']) {
      const res = await patch({ locationAddress: bad });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toContain('위치 정보');
    }
    expect((await patch({ locationAddress: null })).json().book.locationAddress).toBeNull();
  });

  it('이름 검색으로 찾은 추정 위치는 출처·장소 이름·찾은 말을 함께 저장한다', async () => {
    const bookId = (await post('/api/books', { title: '공간 사옥 답사' })).json().book.id;
    const patch = (payload: object) => app.inject({ method: 'PATCH', url: `/api/books/${bookId}`, payload });
    const addr = { region: '서울 종로구 원서동', lat: 37.5762, lng: 126.9879, source: 'kakao-place', place: '아라리오뮤지엄 인 스페이스', query: '공간 사옥', at: '2026-12-05T00:00:00.000Z' };
    expect((await patch({ locationAddress: addr })).json().book.locationAddress).toMatchObject({ source: 'kakao-place', place: '아라리오뮤지엄 인 스페이스', query: '공간 사옥' });
    // 다른 출처 이름은 'kakao' 로, 장소 이름은 버린다
    const other = (await patch({ locationAddress: { ...addr, source: 'evil' } })).json().book.locationAddress;
    expect(other.source).toBe('kakao');
    expect(other.place).toBeUndefined();
  });
});

describe('위치 보완', () => {
  it('예전에 위치를 못 읽은 사진은, 같은 원본을 다시 놓으면 위치만 채운다', async () => {
    const bookId = (await post('/api/books', { title: '세운상가' })).json().book.id;
    const bytes = await sharp({ create: { width: 40, height: 30, channels: 3, background: { r: 9, g: 99, b: 199 } } })
      .jpeg()
      .withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '37/1 34/1 1344/100', GPSLongitudeRef: 'E', GPSLongitude: '126/1 59/1 3732/100' } })
      .toBuffer();
    const first = await upload(bookId, 'SEUN.JPG', bytes);
    expect(first.photo.metadata.gps.lat).toBeCloseTo(37.5704, 3);
    // 예전 읽기 방식이 위치를 놓쳤던 상황을 흉내
    db.prepare("UPDATE archive_photos SET metadata_json = json_remove(metadata_json, '$.gps') WHERE id = ?").run(first.photo.id);
    events.length = 0;

    const again = await upload(bookId, 'SEUN.JPG', bytes);
    expect(again.status).toBe('duplicate');
    expect(again.message).toContain('위치 정보를 채웠습니다');
    expect(again.gpsFilled.metadata.gps.lng).toBeCloseTo(126.9937, 3);
    expect(events.some((e) => e.type === 'photo-updated')).toBe(true);
    // 이미 위치가 있으면 그대로 (한 번 더 놓아도 메시지 없음)
    expect((await upload(bookId, 'SEUN.JPG', bytes)).message).not.toContain('위치');
  });
});
