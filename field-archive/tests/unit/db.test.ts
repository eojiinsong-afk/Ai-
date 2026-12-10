import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Db, DB_FILENAME, openDb } from '../../src/server/db/db';
import { newId } from '../../src/server/db/ids';
import {
  bookLabel,
  countPhotosInBook,
  createBook,
  deleteBook,
  findBook,
  getBook,
  listBooks,
  updateBook,
} from '../../src/server/db/repo/books';
import {
  addTag,
  applyAnalysisResult,
  deletePhoto,
  DuplicatePhotoError,
  getPhoto,
  insertPhoto,
  listPendingPhotoIds,
  listPhotosInBook,
  markAnalysisFailed,
  markAnalysisProcessing,
  type Photo,
  promoteExtraTag,
  removeTag,
  requeueFailed,
  resetInterruptedAnalysis,
  updatePhotoText,
} from '../../src/server/db/repo/photos';
import { searchPhotos, splitTerms, tagCounts } from '../../src/server/db/repo/search';
import { processPhoto, type ProcessedPhoto } from '../../src/server/images/pipeline';
import { type IngestContext, ingestPhoto } from '../../src/server/ingest/ingest-photo';
import { Vocabulary, type VocabularyData, SEED_PATH, VocabularyStore } from '../../src/server/vocab/vocabulary';

const seed = JSON.parse(fs.readFileSync(SEED_PATH, 'utf8')) as VocabularyData;
const vocab = new Vocabulary(seed);

let dataDir: string;
let db: Db;
let ctx: IngestContext;

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fa-db-'));
  db = openDb(dataDir);
  ctx = { db, dataDir, image: { storeMaxPx: 2560, thumbPx: 480, webpQuality: 82, heicDecoder: 'libheif' } };
});
afterEach(() => {
  db.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

let colorSeed = 0;
/** 서로 다른 시험 사진 (색이 달라 지문도 다름). capturedAt: 'YYYY:MM:DD HH:mm:ss' */
async function makeJpeg(capturedAt?: string): Promise<Buffer> {
  colorSeed++;
  const c = { r: (colorSeed * 37) % 256, g: (colorSeed * 91) % 256, b: (colorSeed * 53) % 256 };
  let img = sharp({ create: { width: 40, height: 30, channels: 3, background: c } }).jpeg();
  if (capturedAt) img = img.withExif({ IFD2: { DateTimeOriginal: capturedAt } });
  return img.toBuffer();
}

async function addPhoto(bookId: string, capturedAt?: string, name = 'IMG.jpg'): Promise<Photo> {
  const r = await ingestPhoto(ctx, bookId, await makeJpeg(capturedAt), name);
  if (r.status !== 'added') throw new Error(`추가 실패: ${r.status}`);
  return r.photo;
}

const exists = (key: string) => fs.existsSync(path.join(dataDir, key));

describe('데이터베이스 열기', () => {
  it('설계도를 적용하고, 다시 열어도 한 번만 적용된다', () => {
    expect((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(7);
    const b = createBook(db, { title: '경복궁', visitYm: '2026.03', category: '건축' });
    db.close();
    db = openDb(dataDir);
    expect(getBook(db, b.id)?.title).toBe('경복궁');
    expect(fs.existsSync(path.join(dataDir, DB_FILENAME))).toBe(true);
  });

  it('고유 번호는 만든 순서대로 정렬된다', () => {
    const ids = Array.from({ length: 500 }, () => newId('p'));
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(500);
    expect(ids[0]).toMatch(/^p_[0-9a-z]{22}$/);
  });
});

describe('책', () => {
  it('만들기와 이름표', () => {
    const b = createBook(db, { title: '  경복궁 ', visitYm: '2026.03', category: '건축' });
    expect(b).toMatchObject({ title: '경복궁', visitYm: '2026.03', category: '건축', description: '' });
    expect(bookLabel(b)).toBe('경복궁 / 2026.03');
    expect(bookLabel({ title: '리움', visitYm: null })).toBe('리움');
    expect(findBook(db, '경복궁', '2026.03')?.id).toBe(b.id);
    expect(findBook(db, '경복궁', '2026.04')).toBeNull();
  });

  it('잘못된 값은 한국어로 거절한다', () => {
    expect(() => createBook(db, { title: ' ', category: '건축' })).toThrow('책 제목');
    expect(() => createBook(db, { title: 'A', visitYm: '2026-03', category: '건축' })).toThrow('2026.03 처럼');
    expect(() => createBook(db, { title: 'A', visitYm: '2026.13', category: '건축' })).toThrow('2026.03 처럼');
    expect(() => createBook(db, { title: 'A', category: '기타' as '건축' })).toThrow('건축 또는 전시');
  });

  it('목록: 최근 방문 순, 사진 수, 표지는 가장 먼저 찍은 사진', async () => {
    const a = createBook(db, { title: '경복궁', visitYm: '2026.03', category: '건축' });
    const b = createBook(db, { title: '리움', visitYm: '2026.04', category: '전시' });
    createBook(db, { title: '연월 없음', category: '건축' });
    const late = await addPhoto(a.id, '2026:03:14 15:00:00');
    const early = await addPhoto(a.id, '2026:03:14 09:00:00');
    const books = listBooks(db);
    expect(books.map((x) => x.title)).toEqual(['리움', '경복궁', '연월 없음']);
    const ga = books.find((x) => x.id === a.id)!;
    expect(ga.photoCount).toBe(2);
    expect(ga.pendingCount).toBe(2);
    expect(ga.coverPhoto?.id).toBe(early.id);
    expect(books.find((x) => x.id === b.id)!.coverPhoto).toBeNull();

    updateBook(db, a.id, { coverPhotoId: late.id });
    expect(listBooks(db).find((x) => x.id === a.id)!.coverPhoto?.id).toBe(late.id);
  });

  it('표지는 그 책의 사진만 고를 수 있다', async () => {
    const a = createBook(db, { title: 'A', category: '건축' });
    const b = createBook(db, { title: 'B', category: '건축' });
    const pb = await addPhoto(b.id);
    expect(() => updateBook(db, a.id, { coverPhotoId: pb.id })).toThrow('이 책에 있는 사진만');
  });

  it('책을 지우면 사진 기록과 파일이 모두 지워진다', async () => {
    const a = createBook(db, { title: '경복궁', category: '건축' });
    const keep = createBook(db, { title: '남길 책', category: '건축' });
    const p1 = await addPhoto(a.id);
    const p2 = await addPhoto(a.id);
    const other = await addPhoto(keep.id);
    expect(countPhotosInBook(db, a.id)).toBe(2);
    expect(exists(p1.objectKey) && exists(p1.thumbKey)).toBe(true);

    expect(deleteBook(db, dataDir, a.id)).toBe(2);
    expect(getBook(db, a.id)).toBeNull();
    expect(getPhoto(db, p1.id)).toBeNull();
    for (const p of [p1, p2]) expect(exists(p.objectKey) || exists(p.thumbKey)).toBe(false);
    expect(exists(`images/${a.id}`)).toBe(false);
    // 다른 책은 그대로
    expect(getPhoto(db, other.id)).not.toBeNull();
    expect(exists(other.objectKey)).toBe(true);
    // 검색 색인에서도 빠짐
    expect((db.prepare('SELECT COUNT(*) AS n FROM photos_fts').get() as { n: number }).n).toBe(1);
    expect((db.prepare('SELECT COUNT(*) AS n FROM photo_tags').get() as { n: number }).n).toBe(0);
  });
});

describe('사진 저장', () => {
  it('저장본·썸네일 파일과 기록이 함께 생긴다', async () => {
    const a = createBook(db, { title: '경복궁', visitYm: '2026.03', category: '건축' });
    const p = await addPhoto(a.id, '2026:03:14 10:21:05', 'IMG_0001.JPG');
    expect(p).toMatchObject({
      bookId: a.id,
      filename: 'IMG_0001.JPG',
      mime: 'image/webp',
      width: 40,
      height: 30,
      capturedAt: '2026-03-14T10:21:05',
      analysisStatus: 'pending',
      tags: [],
      title: '',
    });
    expect(p.objectKey).toBe(`images/${a.id}/${p.id}.webp`);
    expect(p.thumbKey).toBe(`thumbs/${p.id}.webp`);
    expect((await sharp(path.join(dataDir, p.objectKey)).metadata()).format).toBe('webp');
    expect(p.dominantColors.length).toBeGreaterThan(0);
    expect(p.warnings.map((w) => w.code)).toEqual(['no_gps']);
    expect(p.metadata.sourceKind).toBe('jpeg');
    // 임시 파일이 남지 않는다
    expect(fs.readdirSync(path.join(dataDir, 'images', a.id)).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('없는 책에는 저장할 수 없다', async () => {
    await expect(ingestPhoto(ctx, 'b_없음', await makeJpeg(), 'x.jpg')).rejects.toThrow('책을 찾을 수 없습니다');
  });

  it('같은 사진은 같은 책이든 다른 책이든 저장하지 않고 어디 있는지 알려 준다', async () => {
    const a = createBook(db, { title: '경복궁', visitYm: '2026.03', category: '건축' });
    const b = createBook(db, { title: '창덕궁', visitYm: '2026.04', category: '건축' });
    const bytes = await makeJpeg();
    const first = await ingestPhoto(ctx, a.id, bytes, 'IMG_1.jpg');
    expect(first.status).toBe('added');
    for (const target of [a.id, b.id]) {
      const again = await ingestPhoto(ctx, target, bytes, 'IMG_1 복사본.jpg');
      expect(again).toMatchObject({ status: 'duplicate', message: "이미 '경복궁 / 2026.03' 책에 있음" });
    }
    expect(countPhotosInBook(db, a.id)).toBe(1);
    expect(countPhotosInBook(db, b.id)).toBe(0);
    expect(fs.existsSync(path.join(dataDir, 'images', b.id))).toBe(false);
  });

  it('지원하지 않는 파일은 건너뛴다', async () => {
    const a = createBook(db, { title: 'A', category: '건축' });
    const r = await ingestPhoto(ctx, a.id, Buffer.from('<?xml?><plist/>'), 'IMG_0001.AAE');
    expect(r).toMatchObject({ status: 'skipped', category: 'sidecar' });
  });

  async function processedJpeg(): Promise<ProcessedPhoto> {
    const r = await processPhoto(await makeJpeg(), 'x.jpg', { ...ctx.image, tmpDir: path.join(dataDir, 'tmp') });
    if (r.status !== 'processed') throw new Error();
    return r;
  }

  it('기록 저장이 실패하면 방금 쓴 파일도 지운다', async () => {
    const a = createBook(db, { title: 'A', category: '건축' });
    const processed = await processedJpeg();
    expect(() =>
      insertPhoto(db, dataDir, a.id, 'x.jpg', processed, {
        beforeInsert: () => {
          throw new Error('흉내낸 저장 실패');
        },
      }),
    ).toThrow('흉내낸 저장 실패');
    expect(fs.readdirSync(path.join(dataDir, 'images', a.id))).toEqual([]);
    expect(fs.readdirSync(path.join(dataDir, 'thumbs'))).toEqual([]);
    expect(countPhotosInBook(db, a.id)).toBe(0);
  });

  it('같은 사진이 동시에 들어와도 하나만 저장된다', async () => {
    const a = createBook(db, { title: '경복궁', visitYm: '2026.03', category: '건축' });
    const processed = await processedJpeg();
    let err: unknown;
    try {
      insertPhoto(db, dataDir, a.id, 'x.jpg', processed, {
        // 확인과 저장 사이에 다른 요청이 같은 사진을 먼저 저장한 상황
        beforeInsert: () => insertPhoto(db, dataDir, a.id, 'x-먼저.jpg', processed),
      });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(DuplicatePhotoError);
    expect((err as DuplicatePhotoError).existing.bookLabel).toBe('경복궁 / 2026.03');
    expect(countPhotosInBook(db, a.id)).toBe(1);
    expect(fs.readdirSync(path.join(dataDir, 'images', a.id))).toHaveLength(1);
    expect(fs.readdirSync(path.join(dataDir, 'thumbs'))).toHaveLength(1);
  });

  it('책 안의 사진은 촬영 시각 순, 시각 없는 사진은 뒤에', async () => {
    const a = createBook(db, { title: 'A', category: '건축' });
    const noTime = await addPhoto(a.id);
    const late = await addPhoto(a.id, '2026:03:14 15:00:00');
    const early = await addPhoto(a.id, '2026:03:14 09:00:00');
    expect(listPhotosInBook(db, a.id).map((p) => p.id)).toEqual([early.id, late.id, noTime.id]);
  });

  it('사진 하나 지우기: 파일도 지우고, 표지였다면 표지도 비운다', async () => {
    const a = createBook(db, { title: 'A', category: '건축' });
    const p = await addPhoto(a.id);
    updateBook(db, a.id, { coverPhotoId: p.id });
    deletePhoto(db, dataDir, p.id);
    expect(getPhoto(db, p.id)).toBeNull();
    expect(exists(p.objectKey) || exists(p.thumbKey)).toBe(false);
    expect(getBook(db, a.id)?.coverPhotoId).toBeNull();
  });
});

describe('태그 1클릭 고치기', () => {
  it('동의어는 표준 태그로, 모르는 말은 보조 태그로 추가된다', async () => {
    const a = createBook(db, { title: 'A', category: '건축' });
    const p = await addPhoto(a.id);
    let r = addTag(db, vocab, p.id, '콘크리트');
    r = addTag(db, vocab, p.id, '브루탈리즘');
    r = addTag(db, vocab, p.id, '노출 콘크리트'); // 이미 있음
    expect(r.tags).toEqual(['노출콘크리트']);
    expect(r.extraTags).toEqual(['브루탈리즘']);
    r = removeTag(db, p.id, '노출콘크리트');
    r = removeTag(db, p.id, '브루탈리즘');
    expect([r.tags, r.extraTags]).toEqual([[], []]);
    expect(() => addTag(db, vocab, p.id, '  ')).toThrow('비어 있습니다');
  });

  it('단어장에 새로 넣은 단어는 기존 사진의 보조 태그에서 표준 태그로 올라간다', async () => {
    const store = new VocabularyStore(dataDir);
    const a = createBook(db, { title: 'A', category: '건축' });
    const p = await addPhoto(a.id);
    addTag(db, store.vocabulary, p.id, '쪽마루');
    expect(getPhoto(db, p.id)!.extraTags).toEqual(['쪽마루']);

    store.addWord('쪽마루', '건축');
    expect(promoteExtraTag(db, store.vocabulary, '쪽마루')).toBe(1);
    expect(getPhoto(db, p.id)).toMatchObject({ tags: ['쪽마루'], extraTags: [] });
    expect(searchPhotos(db, store.vocabulary, { tags: ['쪽마루'] }).total).toBe(1);
  });
});

describe('AI 분석 상태', () => {
  it('대기 → 분석 중 → 완료 / 실패, 실패만 다시 대기로', async () => {
    const a = createBook(db, { title: 'A', category: '건축' });
    const [p1, p2, p3] = [await addPhoto(a.id), await addPhoto(a.id), await addPhoto(a.id)];
    expect(listPendingPhotoIds(db)).toEqual([p1.id, p2.id, p3.id]);

    markAnalysisProcessing(db, p1.id);
    expect(getPhoto(db, p1.id)!.analysisStartedAt).not.toBeNull();
    applyAnalysisResult(db, p1.id, {
      domain: '건축',
      title: '노출콘크리트 계단실',
      tags: ['노출콘크리트', '계단실'],
      extraTags: [],
      description: '천창 아래 계단.',
      ocrText: '',
    });
    markAnalysisProcessing(db, p2.id);
    markAnalysisFailed(db, p2.id, '타임아웃: 120초 안에 답이 없었습니다');
    markAnalysisProcessing(db, p3.id); // 분석 도중 프로그램이 꺼짐

    expect(getPhoto(db, p1.id)).toMatchObject({ analysisStatus: 'done', tags: ['노출콘크리트', '계단실'] });
    expect(getPhoto(db, p2.id)).toMatchObject({ analysisStatus: 'failed', analysisError: expect.stringContaining('타임아웃') });

    expect(resetInterruptedAnalysis(db)).toBe(1);
    expect(getPhoto(db, p3.id)!.analysisStatus).toBe('pending');

    expect(requeueFailed(db)).toBe(1);
    expect(getPhoto(db, p2.id)).toMatchObject({ analysisStatus: 'pending', analysisError: null });
    expect(getPhoto(db, p1.id)!.analysisStatus).toBe('done'); // 완료 사진은 그대로
    expect(listPendingPhotoIds(db)).toEqual([p2.id, p3.id]);
  });
});

describe('통합 검색', () => {
  let A: string;
  let B: string;
  const P: Record<string, Photo> = {};

  beforeEach(async () => {
    A = createBook(db, { title: '경복궁', visitYm: '2026.03', category: '건축' }).id;
    B = createBook(db, { title: '리움 미술관', visitYm: '2026.04', category: '전시' }).id;
    const set = async (key: string, bookId: string, time: string, r: Partial<Parameters<typeof applyAnalysisResult>[2]>) => {
      const p = await addPhoto(bookId, time);
      P[key] = applyAnalysisResult(db, p.id, {
        domain: bookId === A ? '건축' : '전시',
        title: '',
        tags: [],
        extraTags: [],
        description: '',
        ocrText: '',
        ...r,
      });
    };
    await set('stair', A, '2026:03:14 10:00:00', { title: '콘크리트 계단실', tags: ['노출콘크리트', '자연광', '계단실'] });
    await set('eave', A, '2026:03:14 11:00:00', { title: '처마', tags: ['목재', '처마'], description: '나무 처마 아래 그림자' });
    await set('texture', A, '2026:03:14 12:00:00', { title: '벽 질감', tags: ['미장'], extraTags: ['브루탈리즘'], description: '거친 콘크리트 질감' });
    await set('caption', B, '2026:04:02 14:00:00', { title: '작품 캡션', tags: ['작품캡션'], ocrText: '김수근, 공간 사옥 모형, 1971' });
    await set('model', B, '2026:04:02 14:01:00', { title: '사옥 모형', tags: ['건축모형', '노출콘크리트'] });
    // 아직 분석 전 사진 (분야 없음 → 책 분야를 따름)
    P.raw = await addPhoto(B, '2026:04:02 15:00:00');
  });

  const ids = (q: Parameters<typeof searchPhotos>[2]) => searchPhotos(db, vocab, q).items.map((p) => Object.keys(P).find((k) => P[k]!.id === p.id));

  it("'콘크리트': 태그가 맞는 사진 먼저(최근 촬영 순), 글자만 맞는 사진은 뒤에", () => {
    const r = searchPhotos(db, vocab, { q: '콘크리트' });
    expect(r.termTags).toEqual([{ term: '콘크리트', tag: '노출콘크리트' }]);
    expect(ids({ q: '콘크리트' })).toEqual(['model', 'stair', 'texture']);
  });

  it('동의어로 찾기: 나무 → 목재, 모형 → 건축모형', () => {
    expect(ids({ q: '나무' })).toEqual(['eave']);
    expect(ids({ q: '모형' })).toEqual(['model', 'caption']); // 태그 일치 → 사진 속 글자 일치
  });

  it('2글자 이하 단어도 찾는다', () => {
    expect(ids({ q: '목재' })).toEqual(['eave']);
    expect(ids({ q: '처마' })).toEqual(['eave']);
    expect(ids({ q: '질감' })).toEqual(['texture']);
    expect(ids({ q: '김' })).toEqual(['caption']);
  });

  it('사진 속 글자(OCR)·보조 태그·책 이름으로 찾는다', () => {
    expect(ids({ q: '김수근' })).toEqual(['caption']);
    expect(ids({ q: '1971' })).toEqual(['caption']);
    expect(ids({ q: '브루탈' })).toEqual(['texture']);
    expect(ids({ q: '경복궁' })).toEqual(['texture', 'eave', 'stair']);
    expect(ids({ q: '리움' })).toEqual(['raw', 'model', 'caption']);
  });

  it('여러 단어는 모두 맞는 사진만', () => {
    expect(ids({ q: '콘크리트 계단' })).toEqual(['stair']);
    expect(ids({ q: '콘크리트 리움' })).toEqual(['model']);
  });

  it('태그 겹쳐 찾기 (AND), 동의어 태그도 표준으로 바꿔 적용', () => {
    expect(ids({ tags: ['노출콘크리트', '자연광'] })).toEqual(['stair']);
    const r = searchPhotos(db, vocab, { tags: ['콘크리트'] });
    expect(r.appliedTags).toEqual(['노출콘크리트']);
    expect(ids({ tags: ['콘크리트'] })).toEqual(['model', 'stair']);
    expect(ids({ tags: ['브루탈리즘'] })).toEqual(['texture']); // 보조 태그
    expect(ids({ tags: ['노출콘크리트', '처마'] })).toEqual([]);
  });

  it('분야·책 필터와 조합', () => {
    expect(ids({ domain: '전시' })).toEqual(['raw', 'model', 'caption']);
    expect(ids({ q: '콘크리트', domain: '건축' })).toEqual(['stair', 'texture']);
    expect(ids({ q: '콘크리트', bookId: B })).toEqual(['model']);
    expect(ids({ tags: ['노출콘크리트'], domain: '건축', bookId: A })).toEqual(['stair']);
  });

  it('검색어 없이는 전체를 최근 촬영 순으로, 개수 나눠 보기', () => {
    expect(ids({})).toEqual(['raw', 'model', 'caption', 'texture', 'eave', 'stair']);
    const page = searchPhotos(db, vocab, { limit: 2, offset: 2 });
    expect(page.total).toBe(6);
    expect(page.items.map((p) => p.id)).toEqual([P.caption!.id, P.texture!.id]);
  });

  it('특수 문자가 섞여도 멈추지 않는다', () => {
    for (const q of ['"콘크', "'", '%', '_', 'a"b"c', '***', 'NEAR(', '(콘크리트)']) {
      expect(() => searchPhotos(db, vocab, { q })).not.toThrow();
    }
    expect(ids({ q: '"콘크리트"' })).toEqual(['model', 'stair', 'texture']);
  });

  it('검색어 정리: 쉼표·중복·# 처리', () => {
    expect(splitTerms(' #콘크리트,  자연광 콘크리트 ')).toEqual(['콘크리트', '자연광']);
    expect(splitTerms('')).toEqual([]);
  });

  it('태그를 고치면 검색에 바로 반영된다', () => {
    addTag(db, vocab, P.eave!.id, '자연광');
    expect(ids({ tags: ['자연광'] })).toEqual(['eave', 'stair']);
    removeTag(db, P.stair!.id, '자연광');
    expect(ids({ tags: ['자연광'] })).toEqual(['eave']);
    updatePhotoText(db, P.eave!.id, { description: '서까래가 드러난 처마' });
    expect(ids({ q: '서까래' })).toEqual(['eave']);
  });

  it('책 이름을 바꾸면 글자 색인도 함께 바뀐다', () => {
    updateBook(db, A, { title: '경복궁 근정전' });
    const fts = db
      .prepare(`SELECT COUNT(*) AS n FROM photos_fts WHERE photos_fts MATCH '"근정전"'`)
      .get() as { n: number };
    expect(fts.n).toBe(3);
    expect(ids({ q: '근정전' })).toEqual(['texture', 'eave', 'stair']);
  });

  it('태그별 사진 수', () => {
    const counts = tagCounts(db);
    expect(counts[0]).toEqual({ tag: '노출콘크리트', kind: 'standard', count: 2 });
    expect(counts.find((c) => c.tag === '브루탈리즘')).toEqual({ tag: '브루탈리즘', kind: 'extra', count: 1 });
    expect(tagCounts(db, { domain: '전시' }).map((c) => c.tag).sort()).toEqual(['건축모형', '노출콘크리트', '작품캡션'].sort());
  });
});

describe('저장 칸 안전장치', () => {
  it('태그 목록에 같은 태그가 두 번 들어 있어도 저장된다', async () => {
    const a = createBook(db, { title: 'A', category: '건축' });
    const p = await addPhoto(a.id);
    applyAnalysisResult(db, p.id, { domain: '건축', title: '', tags: ['목재', '목재'], extraTags: ['목재', '곡선'], description: '', ocrText: '' });
    const rows = db.prepare('SELECT tag, kind FROM photo_tags WHERE photo_id = ? ORDER BY tag').all(p.id);
    expect(rows.map((r) => ({ ...r }))).toEqual([
      { tag: '곡선', kind: 'extra' },
      { tag: '목재', kind: 'standard' },
    ]);
  });
});
