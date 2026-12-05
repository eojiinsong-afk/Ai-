/** 1-6단계: 분석 대기열, 실패 재시도, 작품-캡션 짝짓기, 폴더 이름 읽기 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AnalysisError } from '../../src/server/ai/errors';
import type { ProviderStatus, VisionProvider, VisionRequest, VisionResponse } from '../../src/server/ai/provider';
import { type Db, openDb } from '../../src/server/db/db';
import { createBook } from '../../src/server/db/repo/books';
import {
  addTag,
  clearManualPairing,
  countByStatus,
  deletePhoto,
  getPhoto,
  type Photo,
  removeTag,
  setManualPairing,
} from '../../src/server/db/repo/photos';
import { ingestPhoto, type IngestContext } from '../../src/server/ingest/ingest-photo';
import { parseFolderName } from '../../src/server/ingest/folder-name';
import { captionSummary, listCaptionPairs, repairBook } from '../../src/server/pairing/apply';
import { computeCaptionPairs, type PairingInput } from '../../src/server/pairing/caption-pairing';
import { reanalyzePhoto, retryFailed } from '../../src/server/queue/retry';
import { AnalysisQueue, type QueueEvent } from '../../src/server/queue/worker';
import { SEED_PATH, Vocabulary, type VocabularyData } from '../../src/server/vocab/vocabulary';

const vocab = new Vocabulary(JSON.parse(fs.readFileSync(SEED_PATH, 'utf8')) as VocabularyData);

// ── 짝짓기 규칙 (데이터베이스 없이) ──
const T0 = Date.parse('2026-03-14T10:00:00Z');
const at = (sec: number) => new Date(T0 + sec * 1000).toISOString().slice(0, 19);
const art = (id: string, sec: number | null, manual = false): PairingInput => ({ id, capturedAt: sec === null ? null : at(sec), tags: ['건축모형'], pairingManual: manual });
const cap = (id: string, sec: number | null): PairingInput => ({ id, capturedAt: sec === null ? null : at(sec), tags: ['작품캡션'], pairingManual: false });

describe('작품-캡션 짝짓기 규칙', () => {
  it('2분(120초) 이내만: 119초는 짝, 121초는 짝 아님', () => {
    expect(computeCaptionPairs([art('a', 0), cap('c', 119)], 120).get('a')).toBe('c');
    expect(computeCaptionPairs([art('a', 0), cap('c', 121)], 120).get('a')).toBeNull();
    expect(computeCaptionPairs([art('a', 0), cap('c', -120)], 120).get('a')).toBe('c');
  });

  it('가장 가까운 캡션, 거리가 같으면 뒤에 찍은 캡션', () => {
    // 작품A → 캡션A → 작품B → 캡션B (30초 간격)
    const r = computeCaptionPairs([art('A', 0), cap('cA', 30), art('B', 60), cap('cB', 90)], 120);
    expect(r.get('A')).toBe('cA');
    expect(r.get('B')).toBe('cB'); // 30초 전 cA 와 30초 뒤 cB 가 같은 거리 → 뒤 캡션
    expect(computeCaptionPairs([art('x', 50), cap('c1', 0), cap('c2', 70)], 120).get('x')).toBe('c2');
    expect(computeCaptionPairs([art('x', 50), cap('c1', 40), cap('c2', 70)], 120).get('x')).toBe('c1');
  });

  it('캡션 하나에 작품 여러 장', () => {
    const r = computeCaptionPairs([art('a1', 0), art('a2', 10), art('a3', 20), cap('c', 40)], 120);
    expect([r.get('a1'), r.get('a2'), r.get('a3')]).toEqual(['c', 'c', 'c']);
  });

  it('촬영 시각이 없으면 짝짓지 않고, 캡션 자신은 짝이 없다', () => {
    const r = computeCaptionPairs([art('a', null), cap('c', 0), art('b', 5), cap('cx', null)], 120);
    expect(r.get('a')).toBeNull();
    expect(r.get('c')).toBeNull();
    expect(r.get('b')).toBe('c'); // 시각 없는 캡션 cx 는 후보에서 빠짐
  });

  it('손으로 지정한 사진은 계산하지 않는다', () => {
    expect(computeCaptionPairs([art('a', 0, true), cap('c', 10)], 120).has('a')).toBe(false);
  });

  it('캡션 요약: 제목, 없으면 사진 속 글자 첫 줄', () => {
    expect(captionSummary({ title: '김수근, 공간 사옥 모형 (1971)', ocrText: '김수근' })).toBe('김수근, 공간 사옥 모형 (1971)');
    expect(captionSummary({ title: ' ', ocrText: '\n  김수근\n공간 사옥' })).toBe('김수근');
    expect(captionSummary({ title: '', ocrText: '' })).toBe('');
  });
});

describe('폴더 이름 읽기', () => {
  it.each([
    ['202603_경복궁', '경복궁', '2026.03'],
    ['2026-03 경복궁', '경복궁', '2026.03'],
    ['2026.03_경복궁', '경복궁', '2026.03'],
    ['20260314_리움 미술관', '리움 미술관', '2026.03'],
    ['[2026.03] 경복궁', '경복궁', '2026.03'],
    ['경복궁_2026.03', '경복궁', '2026.03'],
    ['경복궁 202603', '경복궁', '2026.03'],
    ['경복궁(2026-03)', '경복궁', '2026.03'],
    ['공간_사옥_답사', '공간 사옥 답사', null],
    ['경복궁', '경복궁', null],
    ['202613_이상한달', '202613_이상한달'.replace('_', ' '), null],
  ])('%s → %s / %s', (name, title, ym) => {
    expect(parseFolderName(name)).toMatchObject({ title, visitYm: ym });
  });

  it('전시·展·exhibition 이 있으면 전시 책', () => {
    expect(parseFolderName('202604_김수근 전시').category).toBe('전시');
    expect(parseFolderName('2026.04 建築展').category).toBe('전시');
    expect(parseFolderName('Exhibition_2026.05').category).toBe('전시');
    expect(parseFolderName('202603_경복궁').category).toBeNull();
  });
});

// ── 데이터베이스와 대기열 ──
let dataDir: string;
let db: Db;
let ctx: IngestContext;
let bookId: string;

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fa-queue-'));
  db = openDb(dataDir);
  ctx = { db, dataDir, image: { storeMaxPx: 2560, thumbPx: 480, webpQuality: 82, heicDecoder: 'libheif' } };
  bookId = createBook(db, { title: '김수근 전', visitYm: '2026.04', category: '전시' }).id;
});
afterEach(() => {
  db.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

let colorSeed = 0;
async function addPhoto(name: string, capturedAt?: string, book = bookId): Promise<Photo> {
  colorSeed++;
  let img = sharp({ create: { width: 40, height: 30, channels: 3, background: { r: (colorSeed * 37) % 256, g: (colorSeed * 91) % 256, b: (colorSeed * 53) % 256 } } }).jpeg();
  if (capturedAt) img = img.withExif({ IFD2: { DateTimeOriginal: capturedAt } });
  const r = await ingestPhoto(ctx, book, await img.toBuffer(), name);
  if (r.status !== 'added') throw new Error(r.status);
  return r.photo;
}

/** 가짜 AI: 파일 이름으로 답을 정한다. 이름에 'cap' 이 있으면 캡션 */
class FakeAi implements VisionProvider {
  readonly name = 'fake';
  readonly model = 'fake-vl';
  state: ProviderStatus['state'] = 'ready';
  active = 0;
  maxActive = 0;
  order: string[] = [];
  delayMs = 5;
  /** 요청마다 답을 정한다 (null 이면 기본 답) */
  script: (n: number) => Error | null = () => null;
  private n = 0;
  /** 다음 요청이 어느 사진인지 알 수 없으므로, 대기열의 started 소식으로 이름을 받아 둔다 */
  nextName = '';

  async analyze(req: VisionRequest, signal?: AbortSignal): Promise<VisionResponse> {
    this.active++;
    this.maxActive = Math.max(this.maxActive, this.active);
    const name = this.nextName;
    this.order.push(name);
    try {
      await new Promise<void>((resolve, reject) => {
        if (signal?.aborted) return reject(new AnalysisError('timeout', '요청이 중단되었습니다'));
        const t = setTimeout(resolve, this.delayMs);
        signal?.addEventListener('abort', () => {
          clearTimeout(t);
          reject(new AnalysisError('timeout', '요청이 중단되었습니다'));
        });
      });
      const err = this.script(++this.n);
      if (err) throw err;
      const isCap = name.includes('cap');
      return {
        text: JSON.stringify({
          domain: '전시',
          ocr_text: isCap ? `김수근\n${name} 모형, 1971` : '',
          title: isCap ? `김수근, ${name} (1971)` : `${name} 모형`,
          standard_tags: isCap ? ['작품캡션'] : ['건축모형'],
          extra_tags: [],
          description: '',
        }),
        stats: { totalMs: this.delayMs, loadMs: 0, promptTokens: 1, outputTokens: 1 },
      };
    } finally {
      this.active--;
    }
  }
  async status(): Promise<ProviderStatus> {
    return { state: this.state, message: this.state, model: this.model, version: null, loaded: false, loadedUntil: null };
  }
  async warmup() {
    return 0;
  }
}

function makeQueue(ai: FakeAi, recheckMs = 20) {
  const q = new AnalysisQueue({
    db,
    dataDir,
    vocab: () => vocab,
    provider: ai,
    analyzeOptions: { analyzeMaxPx: 256, analyzeMaxPxText: 256 },
    pairingWindowSec: 120,
    recheckMs,
  });
  const events: QueueEvent[] = [];
  q.on((e) => {
    events.push(e);
    if (e.type === 'started') ai.nextName = e.filename;
  });
  return { q, events };
}

const waitFor = async (cond: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('기다리다 시간 초과');
    await new Promise((r) => setTimeout(r, 5));
  }
};

describe('분석 대기열', () => {
  it('올린 순서대로 한 장씩만 분석하고, 결과와 짝을 저장한다', async () => {
    await addPhoto('a1', '2026:04:01 10:00:00');
    await addPhoto('a2', '2026:04:01 10:00:20');
    await addPhoto('cap1', '2026:04:01 10:00:40');
    await addPhoto('a3', '2026:04:01 10:10:00'); // 캡션과 10분 차이 → 짝 없음
    const ai = new FakeAi();
    const { q, events } = makeQueue(ai);
    q.start();
    await q.whenIdle();
    await q.stop();

    expect(ai.order).toEqual(['a1', 'a2', 'cap1', 'a3']);
    expect(ai.maxActive).toBe(1);
    expect(countByStatus(db, bookId)).toEqual({ pending: 0, processing: 0, done: 4, failed: 0 });
    expect(events.filter((e) => e.type === 'started').map((e) => (e as { remaining: number }).remaining)).toEqual([4, 3, 2, 1]);
    const pairs = listCaptionPairs(db, bookId);
    expect(pairs.map((p) => [p.artwork.filename, p.caption.filename, p.summary])).toEqual([
      ['a1', 'cap1', '김수근, cap1 (1971)'],
      ['a2', 'cap1', '김수근, cap1 (1971)'],
    ]);
    expect(events.some((e) => e.type === 'paired')).toBe(true);
    expect(events.at(-1)?.type).toBe('stopped');
  });

  it('새 사진이 들어오면 깨워서 이어서 분석한다', async () => {
    const ai = new FakeAi();
    const { q } = makeQueue(ai);
    q.start();
    expect(q.state).toBe('idle');
    await addPhoto('late');
    q.wake();
    await waitFor(() => countByStatus(db).done === 1);
    await q.stop();
  });

  it('사진 탓 오류는 "실패"로 기록하고 다음 사진으로 넘어간다', async () => {
    await addPhoto('p1');
    await addPhoto('p2');
    const ai = new FakeAi();
    ai.script = (n) => (n === 1 ? new AnalysisError('timeout', '120초 안에 답을 끝내지 못했습니다') : null);
    const { q, events } = makeQueue(ai);
    q.start();
    await q.whenIdle();
    await q.stop();
    const failed = events.find((e) => e.type === 'failed') as Extract<QueueEvent, { type: 'failed' }>;
    expect(failed).toMatchObject({ filename: 'p1', code: 'timeout', error: expect.stringMatching(/^시간 초과: /), hint: expect.any(String) });
    expect(countByStatus(db)).toMatchObject({ failed: 1, done: 1 });
  });

  it('Ollama 가 꺼지면 실패로 쌓지 않고 대기로 둔 채 멈췄다가, 켜지면 이어 간다', async () => {
    await addPhoto('p1');
    await addPhoto('p2');
    await addPhoto('p3');
    const ai = new FakeAi();
    ai.script = (n) => (n === 2 ? new AnalysisError('ollama_unreachable', 'http://localhost:11434 에 연결할 수 없습니다') : null);
    ai.state = 'not_running';
    const { q, events } = makeQueue(ai, 20);
    q.start();
    await waitFor(() => q.state === 'paused');
    expect(countByStatus(db)).toEqual({ pending: 2, processing: 0, done: 1, failed: 0 });
    expect(events.find((e) => e.type === 'paused')).toMatchObject({ code: 'ollama_unreachable' });
    expect(q.pausedBecause).toContain('Ollama 미실행');
    // 멈춘 동안은 확인만 하고 분석하지 않는다
    await new Promise((r) => setTimeout(r, 80));
    expect(ai.order).toHaveLength(2);

    ai.state = 'ready';
    await waitFor(() => countByStatus(db).done === 3);
    expect(events.some((e) => e.type === 'resumed')).toBe(true);
    expect(countByStatus(db).failed).toBe(0);
    await q.stop();
  });

  it('모델이 없을 때도 같은 방식으로 멈춘다', async () => {
    await addPhoto('p1');
    const ai = new FakeAi();
    ai.script = () => new AnalysisError('model_missing', "'x' 모델이 없습니다");
    ai.state = 'model_missing';
    const { q } = makeQueue(ai, 1000);
    q.start();
    await waitFor(() => q.state === 'paused');
    expect(getPhoto(db, (await db.prepare('SELECT id FROM archive_photos').get() as { id: string }).id)!.analysisStatus).toBe('pending');
    await q.stop();
  });

  it('끌 때 분석 중이던 사진은 대기로 돌아가고, 다시 켜면 이어서 분석한다', async () => {
    const p = await addPhoto('slow');
    const ai = new FakeAi();
    ai.delayMs = 10_000;
    const { q } = makeQueue(ai);
    q.start();
    await waitFor(() => getPhoto(db, p.id)!.analysisStatus === 'processing');
    await q.stop();
    expect(getPhoto(db, p.id)!.analysisStatus).toBe('pending');

    ai.delayMs = 5;
    const { q: q2 } = makeQueue(ai);
    q2.start();
    await q2.whenIdle();
    await q2.stop();
    expect(getPhoto(db, p.id)!.analysisStatus).toBe('done');
  });

  it('프로그램이 갑자기 꺼져 "분석 중"으로 남은 사진도 시작할 때 대기로 되돌린다', async () => {
    const p = await addPhoto('crash');
    db.prepare("UPDATE archive_photos SET analysis_status = 'processing' WHERE id = ?").run(p.id);
    const { q } = makeQueue(new FakeAi());
    q.start();
    await q.whenIdle();
    await q.stop();
    expect(getPhoto(db, p.id)!.analysisStatus).toBe('done');
  });

  it('저장된 사진 파일이 없어지면 사진 오류로 실패', async () => {
    const p = await addPhoto('gone');
    fs.rmSync(path.join(dataDir, p.objectKey));
    const { q, events } = makeQueue(new FakeAi());
    q.start();
    await q.whenIdle();
    await q.stop();
    expect(events.find((e) => e.type === 'failed')).toMatchObject({ code: 'image_error' });
  });
});

describe('다시 분석하기', () => {
  it('실패한 사진만 대기로 (완료는 그대로), 책별로도', async () => {
    const other = createBook(db, { title: '다른 책', category: '건축' }).id;
    const ok = await addPhoto('ok');
    const bad = await addPhoto('bad');
    const bad2 = await addPhoto('bad2', undefined, other);
    db.prepare("UPDATE archive_photos SET analysis_status = 'done' WHERE id = ?").run(ok.id);
    db.prepare("UPDATE archive_photos SET analysis_status = 'failed', analysis_error = '시간 초과: x' WHERE id IN (?, ?)").run(bad.id, bad2.id);
    let woke = 0;
    const queue = { wake: () => woke++ };

    expect(retryFailed(db, queue, bookId)).toBe(1);
    expect(getPhoto(db, bad.id)).toMatchObject({ analysisStatus: 'pending', analysisError: null });
    expect(getPhoto(db, bad2.id)!.analysisStatus).toBe('failed');
    expect(getPhoto(db, ok.id)!.analysisStatus).toBe('done');
    expect(retryFailed(db, queue)).toBe(1);
    expect(retryFailed(db, queue)).toBe(0);
    expect(woke).toBe(2);
  });

  it('사진 한 장 다시 분석: 완료된 사진도 가능, 대기·분석 중이면 그대로', async () => {
    const p = await addPhoto('p');
    expect(reanalyzePhoto(db, null, p.id)).toBe(false); // 이미 대기
    db.prepare("UPDATE archive_photos SET analysis_status = 'done' WHERE id = ?").run(p.id);
    expect(reanalyzePhoto(db, null, p.id)).toBe(true);
    expect(getPhoto(db, p.id)!.analysisStatus).toBe('pending');
    expect(() => reanalyzePhoto(db, null, 'p_없음')).toThrow('찾을 수 없습니다');
  });
});

describe('짝짓기 저장', () => {
  async function setup() {
    const a = await addPhoto('a', '2026:04:01 10:00:00');
    const c = await addPhoto('c', '2026:04:01 10:00:30');
    addTag(db, vocab, c.id, '작품캡션');
    repairBook(db, bookId, 120);
    return { a, c };
  }

  it('다른 책의 캡션과는 짝짓지 않는다', async () => {
    const other = createBook(db, { title: '다른 전시', category: '전시' }).id;
    const a = await addPhoto('a', '2026:04:01 10:00:00');
    const c = await addPhoto('c', '2026:04:01 10:00:10', other);
    addTag(db, vocab, c.id, '작품캡션');
    repairBook(db, bookId, 120);
    repairBook(db, other, 120);
    expect(getPhoto(db, a.id)!.pairedCaptionPhotoId).toBeNull();
  });

  it('작품캡션 태그를 지우면 짝이 풀리고, 캡션 사진을 지워도 풀린다', async () => {
    const { a, c } = await setup();
    expect(getPhoto(db, a.id)!.pairedCaptionPhotoId).toBe(c.id);
    removeTag(db, c.id, '작품캡션');
    expect(repairBook(db, bookId, 120)).toMatchObject({ changed: 1, paired: 0 });
    expect(getPhoto(db, a.id)!.pairedCaptionPhotoId).toBeNull();

    addTag(db, vocab, c.id, '캡션'); // 동의어로 붙여도 작품캡션
    repairBook(db, bookId, 120);
    expect(getPhoto(db, a.id)!.pairedCaptionPhotoId).toBe(c.id);
    deletePhoto(db, dataDir, c.id);
    expect(getPhoto(db, a.id)!.pairedCaptionPhotoId).toBeNull();
  });

  it('손으로 지정한 짝은 자동 계산이 바꾸지 않고, "자동으로 되돌리기"로만 풀린다', async () => {
    const { a, c } = await setup();
    const c2 = await addPhoto('c2', '2026:04:01 11:00:00');
    setManualPairing(db, a.id, c2.id);
    expect(repairBook(db, bookId, 120).changed).toBe(0);
    expect(getPhoto(db, a.id)).toMatchObject({ pairedCaptionPhotoId: c2.id, pairingManual: true });
    expect(listCaptionPairs(db, bookId).find((p) => p.artwork.id === a.id)?.manual).toBe(true);

    // "캡션 없음"으로 고정도 가능
    setManualPairing(db, a.id, null);
    repairBook(db, bookId, 120);
    expect(getPhoto(db, a.id)!.pairedCaptionPhotoId).toBeNull();

    clearManualPairing(db, a.id);
    repairBook(db, bookId, 120);
    expect(getPhoto(db, a.id)).toMatchObject({ pairedCaptionPhotoId: c.id, pairingManual: false });
  });

  it('손으로 지정한 캡션 사진이 지워지면 다시 자동 계산을 따른다', async () => {
    const { a, c } = await setup();
    const c2 = await addPhoto('c2', '2026:04:01 11:00:00');
    setManualPairing(db, a.id, c2.id);
    deletePhoto(db, dataDir, c2.id);
    expect(getPhoto(db, a.id)!.pairingManual).toBe(false);
    repairBook(db, bookId, 120);
    expect(getPhoto(db, a.id)!.pairedCaptionPhotoId).toBe(c.id);
  });

  it('손 지정 검사: 자기 자신·다른 책은 안 됨', async () => {
    const { a } = await setup();
    const other = createBook(db, { title: '다른 책', category: '전시' }).id;
    const x = await addPhoto('x', undefined, other);
    expect(() => setManualPairing(db, a.id, a.id)).toThrow('자기 자신');
    expect(() => setManualPairing(db, a.id, x.id)).toThrow('같은 책');
  });
});
