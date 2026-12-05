import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AnalysisError } from '../../src/server/ai/errors';
import type { ProviderStatus, VisionProvider, VisionRequest, VisionResponse } from '../../src/server/ai/provider';
import { saveReport } from '../../src/server/eval';
import {
  domainFromFolder,
  listSamplePhotos,
  parseDomain,
  readAnswerKey,
  splitTagCell,
  syncAnswerKey,
  writeAnswerKey,
} from '../../src/server/eval/answer-key';
import { decodeCsvBytes, parseCsv, toCsv } from '../../src/server/eval/csv';
import { countTags, editDistance, judge, ocrSimilarity, summarize } from '../../src/server/eval/metrics';
import { comparisonText, displayWidth, htmlReport, summaryTable, terminalReport } from '../../src/server/eval/report';
import { comboOptions, defaultCombos, type EvalReport, loadEvalPhotos, runEval, tuneCombos } from '../../src/server/eval/runner';
import { SEED_PATH, Vocabulary, type VocabularyData } from '../../src/server/vocab/vocabulary';

const vocab = new Vocabulary(JSON.parse(fs.readFileSync(SEED_PATH, 'utf8')) as VocabularyData);

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fa-eval-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('표 파일(CSV)', () => {
  it('쉼표·따옴표·줄바꿈이 든 칸도 그대로 왕복', () => {
    const rows = [
      ['파일명', '정답 태그', '사진 속 글자'],
      ['전시/IMG_1.HEIC', '건축모형, 작품캡션', '김수근\n"공간" 사옥, 1971'],
      [' 앞뒤 공백 ', '', ''],
    ];
    const csv = toCsv(rows);
    expect(csv.startsWith('﻿')).toBe(true);
    expect(parseCsv(decodeCsvBytes(Buffer.from(csv, 'utf8')))).toEqual(rows);
  });

  it('엑셀 기본 저장(EUC-KR)·세미콜론·빈 줄도 읽는다', () => {
    // "파일명,분야\nA.jpg,전시" 를 EUC-KR 로
    const euckr = Buffer.from([0xc6, 0xc4, 0xc0, 0xcf, 0xb8, 0xed, 0x2c, 0xba, 0xd0, 0xbe, 0xdf, 0x0a, 0x41, 0x2e, 0x6a, 0x70, 0x67, 0x2c, 0xc0, 0xfc, 0xbd, 0xc3]);
    expect(parseCsv(decodeCsvBytes(euckr))).toEqual([
      ['파일명', '분야'],
      ['A.jpg', '전시'],
    ]);
    expect(parseCsv('a;b;c\n1;2;3\n\n')).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
    ]);
  });
});

describe('정답지', () => {
  async function samples(files: string[]) {
    const s = path.join(dir, 'samples');
    for (const f of files) {
      fs.mkdirSync(path.dirname(path.join(s, f)), { recursive: true });
      fs.writeFileSync(path.join(s, f), await sharp({ create: { width: 32, height: 24, channels: 3, background: '#abc' } }).jpeg().toBuffer());
    }
    fs.writeFileSync(path.join(s, '메모.txt'), 'x');
    fs.writeFileSync(path.join(s, '.DS_Store'), 'x');
    return s;
  }

  it('사진 목록: 하위 폴더 포함, 사진만', async () => {
    const s = await samples(['전시/b.jpg', '건축/a.JPG', 'c.jpg']);
    expect(listSamplePhotos(s)).toEqual(['건축/a.JPG', '전시/b.jpg', 'c.jpg']);
    expect(listSamplePhotos(path.join(dir, '없음'))).toEqual([]);
  });

  it('빈 정답지를 만들고, 다시 실행해도 적어 둔 줄은 지키고 새 사진만 추가', async () => {
    const s = await samples(['건축/a.jpg', '전시/b.jpg']);
    const key = path.join(dir, 'expected.csv');
    expect(syncAnswerKey(s, key)).toMatchObject({ added: ['건축/a.jpg', '전시/b.jpg'], total: 2 });
    let rows = readAnswerKey(key);
    expect(rows.map((r) => [r.file, r.domain])).toEqual([
      ['건축/a.jpg', '건축'],
      ['전시/b.jpg', '전시'],
    ]);

    rows[0]!.tags = ['콘크리트', '계단실'];
    rows[0]!.note = '천창 아래';
    writeAnswerKey(key, rows);
    await samples(['건축/c.jpg']);
    expect(syncAnswerKey(s, key)).toMatchObject({ added: ['건축/c.jpg'], total: 3 });
    rows = readAnswerKey(key);
    expect(rows[0]).toMatchObject({ tags: ['콘크리트', '계단실'], note: '천창 아래' });
    expect(rows).toHaveLength(3);
  });

  it('칸 해석: 분야 여러 표기, 태그 구분자', () => {
    expect(parseDomain(' 전시 ')).toBe('전시');
    expect(parseDomain('Architecture')).toBe('건축');
    expect(parseDomain('')).toBeNull();
    expect(splitTagCell('노출콘크리트, #계단실/천창、 자연광')).toEqual(['노출콘크리트', '계단실', '천창', '자연광']);
    expect(domainFromFolder('2026-리움/전시/a.jpg')).toBe('전시');
    expect(domainFromFolder('a.jpg')).toBeNull();
  });

  it('열 순서가 바뀌어도 제목 줄로 찾아 읽는다', () => {
    const key = path.join(dir, 'k.csv');
    fs.writeFileSync(key, toCsv([['메모', '정답 태그', '파일명', '분야'], ['m', '목재', 'x.jpg', '건축'], ['', '', '', '']]));
    expect(readAnswerKey(key)).toEqual([{ file: 'x.jpg', domain: '건축', tags: ['목재'], ocr: '', note: 'm' }]);
  });
});

describe('점수 계산', () => {
  it('태그: 동의어로 적은 정답도 맞게 비교', () => {
    expect(countTags(['노출콘크리트', '계단실', '천창', '곡선'], ['콘크리트', '계단실', '자연광'], vocab)).toEqual({
      hit: 2,
      predicted: 4,
      expected: 3,
    });
  });

  it('글자 일치율: 띄어쓰기·줄바꿈 차이는 무시', () => {
    expect(editDistance([...'kitten'], [...'sitting'])).toBe(3);
    expect(ocrSimilarity('김수근 공간사옥\n1971', '김수근\n공간 사옥 1971')).toBe(1);
    expect(ocrSimilarity('김수근 공간사옥', '김수근 공간 사옥 1971')).toBeCloseTo(7 / 11, 5);
    expect(ocrSimilarity('', '글자')).toBe(0);
    expect(ocrSimilarity('아무거나', '')).toBeNull();
  });

  it('요약: 성공만 시간 평균, 정답 있는 사진만 점수', () => {
    const s = summarize(
      [
        { ok: true, wallMs: 4000, attempts: 1, domain: '건축', tags: ['노출콘크리트', '천창'], ocrText: '', expected: { domain: '건축', tags: ['콘크리트'], ocr: '' } },
        { ok: true, wallMs: 6000, attempts: 2, domain: '건축', tags: ['작품캡션'], ocrText: '김수근 1971', expected: { domain: '전시', tags: ['작품캡션', '건축모형'], ocr: '김수근 1971' } },
        { ok: true, wallMs: 2000, attempts: 1, domain: '건축', tags: ['목재'], expected: null },
        { ok: false, errorCode: 'parse_error', wallMs: 9000, attempts: 0, expected: null },
      ],
      vocab,
      3000,
    );
    expect(s).toMatchObject({
      photos: 4,
      succeeded: 3,
      failed: 1,
      parseErrors: 1,
      retried: 1,
      avgSec: 4,
      maxSec: 6,
      warmupSec: 3,
      domainAcc: 0.5,
      domainN: 2,
      tagPrecision: 2 / 3,
      tagRecall: 2 / 3,
      tagN: 2,
      ocr: 1,
      ocrN: 1,
    });
    expect(s.failures).toEqual({ parse_error: 1 });
    expect(judge(s)).toEqual({ speed: 'pass', speedArch: 'pass', speedText: 'none', domain: 'fail', tags: 'fail', ocr: 'pass' });
  });

  it('정답지가 비면 점수·판정 없음', () => {
    const s = summarize([{ ok: true, wallMs: 1000, attempts: 1, tags: ['목재'], expected: null }], vocab, null);
    expect([s.domainAcc, s.tagPrecision, s.tagRecall, s.ocr]).toEqual([null, null, null, null]);
    expect(judge(s)).toEqual({ speed: 'pass', speedArch: 'pass', speedText: 'none', domain: 'none', tags: 'none', ocr: 'none' });
  });

  it('속도 기준은 분야별: 건축 10초 · 전시 30초', () => {
    const run = (photoDomain: string, sec: number) => ({ ok: true, wallMs: sec * 1000, attempts: 1, photoDomain, tags: [], expected: null });
    const s = summarize([run('건축', 9), run('건축', 11), run('전시', 26)], vocab, null);
    expect([s.avgSecArch, s.avgSecText]).toEqual([10, 26]);
    expect(judge(s)).toMatchObject({ speed: 'pass', speedArch: 'pass', speedText: 'pass' });
    const slow = summarize([run('건축', 12), run('전시', 26)], vocab, null);
    expect(judge(slow)).toMatchObject({ speed: 'fail', speedArch: 'fail', speedText: 'pass' });
  });
});

describe('조합', () => {
  it('기본: 설정의 모델 × 태그 막기/자유, --models 로 여러 모델', () => {
    const c = defaultCombos('qwen3-vl:2b-instruct', { exhibitionPx: 1280 });
    expect(c.map((x) => x.label)).toEqual(['2b-instruct · 태그막기', '2b-instruct · 태그자유']);
    const two = defaultCombos('qwen3-vl:2b-instruct', { models: ['qwen3-vl:2b-instruct', 'qwen3-vl:2b'], exhibitionPx: 1280 });
    expect(two.map((x) => x.model)).toEqual(['qwen3-vl:2b-instruct', 'qwen3-vl:2b-instruct', 'qwen3-vl:2b', 'qwen3-vl:2b']);
  });

  it('--tune: 설정 비교 4조합 (모델·태그막기 고정)', () => {
    const c = tuneCombos('qwen3-vl:2b-instruct', { exhibitionPx: 1280, numCtx: 8192, numPredict: { 건축: 512, 전시: 1536 } });
    expect(c.map((x) => x.label)).toEqual(['① 처음 설정', '② 안전 설정', '③ 안전 · 건축768', '④ 안전 · 반복억제1.1']);
    expect(c.every((x) => x.model === 'qwen3-vl:2b-instruct' && x.restrictTags)).toBe(true);
    expect(c[0]!.settings).toEqual({ numCtx: 16384, numPredict: null, repetitionGuard: false, fieldLimits: false, repeatPenalty: null });
    expect(c[1]!.settings).toMatchObject({ numCtx: 8192, repetitionGuard: true, fieldLimits: true });
    expect(c[2]!.architecturePx).toBe(768);
    expect(c[3]!.settings!.repeatPenalty).toBe(1.1);
    // 조합 설정이 분석 옵션으로 그대로 넘어간다
    const o = comboOptions(c[2]!, { analyzeMaxPx: 1024, baseOptions: { repetitionGuard: false } });
    expect(o).toMatchObject({ analyzeMaxPx: 768, analyzeMaxPxText: 1280, numCtx: 8192, numPredict: { 건축: 512, 전시: 1536 }, repetitionGuard: true });
    expect(comboOptions(c[0]!, { analyzeMaxPx: 1024 })).toMatchObject({ analyzeMaxPx: 1024, numPredict: null, repetitionGuard: false, fieldLimits: false });
  });

  it('--sizes 면 전시 1024px 조합 추가, --models 로 모델 지정', () => {
    const c = defaultCombos('qwen3-vl:2b', { models: ['qwen3-vl:4b'], withSizes: true, exhibitionPx: 1280 });
    expect(c.map((x) => [x.label, x.exhibitionPx])).toEqual([
      ['4b · 태그막기', 1280],
      ['4b · 태그자유', 1280],
      ['4b · 태그막기 · 전시1024', 1024],
    ]);
  });
});

// ── 가짜 AI 로 전체 흐름 ──
class FakeProvider implements VisionProvider {
  readonly name = 'fake';
  calls: VisionRequest[] = [];
  constructor(
    readonly model: string,
    private readonly answer: (req: VisionRequest, n: number) => string | Error,
    private readonly state: ProviderStatus['state'] = 'ready',
  ) {}
  async analyze(req: VisionRequest): Promise<VisionResponse> {
    this.calls.push(req);
    const a = this.answer(req, this.calls.length);
    if (a instanceof Error) throw a;
    return { text: a, stats: { totalMs: 1200, loadMs: 5, promptTokens: 700, outputTokens: 80 } };
  }
  async status(): Promise<ProviderStatus> {
    return { state: this.state, message: this.state === 'model_missing' ? `${this.model} 모델 없음` : '준비됨', model: this.model, version: '0.40.19', loaded: false, loadedUntil: null };
  }
  async warmup() {
    return 2500;
  }
}

describe('시험 실행 (가짜 AI)', () => {
  async function setup(withAnswers: boolean) {
    const s = path.join(dir, 'samples');
    fs.mkdirSync(path.join(s, '전시'), { recursive: true });
    fs.mkdirSync(path.join(s, '건축'), { recursive: true });
    fs.writeFileSync(path.join(s, '건축', 'stair.jpg'), await sharp({ create: { width: 64, height: 48, channels: 3, background: '#999' } }).jpeg().toBuffer());
    fs.writeFileSync(path.join(s, '전시', 'caption.jpg'), await sharp({ create: { width: 64, height: 48, channels: 3, background: '#eee' } }).jpeg().toBuffer());
    fs.writeFileSync(path.join(s, '건축', 'broken.jpg'), 'not a photo');
    const key = path.join(dir, 'expected.csv');
    syncAnswerKey(s, key);
    if (withAnswers) {
      const rows = readAnswerKey(key);
      rows.find((r) => r.file === '건축/stair.jpg')!.tags = ['콘크리트', '계단실'];
      Object.assign(rows.find((r) => r.file === '전시/caption.jpg')!, { tags: ['작품캡션'], ocr: '김수근\n공간 사옥 모형, 1971' });
      writeAnswerKey(key, rows);
    }
    const files = listSamplePhotos(s);
    return loadEvalPhotos(s, files, readAnswerKey(key), { storeMaxPx: 2560, thumbPx: 240, webpQuality: 82, heicDecoder: 'libheif', tmpDir: path.join(dir, 'tmp') });
  }

  const answerFor = (req: VisionRequest) =>
    JSON.stringify(
      req.system.includes('전시 관람')
        ? { domain: '전시', ocr_text: '김수근\n공간 사옥 모형 1971', title: '김수근, 공간 사옥 모형 (1971)', standard_tags: ['작품캡션', '건축모형'], extra_tags: [], description: '모형 캡션.' }
        : { domain: '건축', ocr_text: '', title: '노출콘크리트 계단실', standard_tags: ['노출콘크리트', '계단실', '천창'], extra_tags: ['곡선'], description: '계단.' },
    );

  it('정답지가 비어 있어도 4조합 비교표가 나온다', async () => {
    const { photos, skipped } = await setup(false);
    expect(photos.map((p) => [p.file, p.domain, p.domainSource])).toEqual([
      ['건축/stair.jpg', '건축', '정답지'],
      ['전시/caption.jpg', '전시', '정답지'],
    ]);
    expect(skipped).toEqual([{ file: '건축/broken.jpg', reason: expect.stringContaining('사진 파일이 아닙니다') }]);

    const providers: FakeProvider[] = [];
    const combos = defaultCombos('qwen3-vl:2b', { models: ['qwen3-vl:2b', 'qwen3-vl:2b-instruct'], exhibitionPx: 1280 });
    const reports = await runEval(photos, combos, {
      vocab,
      analyzeMaxPx: 1024,
      makeProvider: (m) => {
        const p = new FakeProvider(m, answerFor);
        providers.push(p);
        return p;
      },
    });
    expect(reports).toHaveLength(4);
    expect(reports.every((r) => r.runs.length === 2 && r.runs.every((x) => x.ok))).toBe(true);
    // 분야는 폴더 이름(건축/전시)으로 정답지에 자동으로 채워져 있다
    expect(reports[0]!.summary).toMatchObject({ tagPrecision: null, ocr: null, domainAcc: 1, warmupSec: 2.5 });
    // 태그 막기/자유가 실제로 다른 양식으로 보내졌는지
    expect(providers.map((p) => p.model)).toEqual(['qwen3-vl:2b', 'qwen3-vl:2b', 'qwen3-vl:2b-instruct', 'qwen3-vl:2b-instruct']);
    expect((providers[0]!.calls[0]!.schema as any).properties.standard_tags.items.enum).toBeDefined();
    expect((providers[1]!.calls[0]!.schema as any).properties.standard_tags.items.enum).toBeUndefined();
    // 건축 사진은 건축 지시문, 전시 사진은 전시 지시문
    expect(providers[0]!.calls.map((c) => c.system.includes('전시 관람'))).toEqual([false, true]);

    const report: EvalReport = { startedAt: '2026-12-04T10:00:00.000Z', finishedAt: '2026-12-04T10:05:00.000Z', photos: photos.map(({ image: _i, thumbnail, ...rest }) => ({ ...rest, thumbnailBase64: thumbnail.toString('base64') })), skippedFiles: skipped, combos: reports };
    const text = terminalReport(report);
    expect(text).toContain('태그·글자 칸이 비어 있어');
    expect(text).toContain('■ 전시/caption.jpg  [전시 · 정답지]');
    expect(text).toContain('2b-instruct · 태그자유');
    expect(text).toContain('김수근, 공간 사옥 모형 (1971)');
    expect(text).toContain('글자 김수근 / 공간 사옥 모형 1971');
    expect(text).toContain('(+곡선)');
    expect(text).toContain('건너뛴 파일: 건축/broken.jpg');

    const saved = saveReport(path.join(dir, 'reports'), report, vocab);
    const html = fs.readFileSync(saved.latest, 'utf8');
    expect(html).toContain('<th>2b · 태그막기</th>');
    expect(html).toContain('data:image/webp;base64,');
    expect(fs.existsSync(saved.json)).toBe(true);
    expect(JSON.parse(fs.readFileSync(saved.json, 'utf8')).photos[0].thumbnailBase64).toBeUndefined();
  });

  it('정답지를 채우면 점수와 합격 표시가 나온다', async () => {
    const { photos, skipped } = await setup(true);
    const reports = await runEval(photos, defaultCombos('qwen3-vl:2b', { models: ['qwen3-vl:2b'], exhibitionPx: 1280 }), {
      vocab,
      analyzeMaxPx: 1024,
      makeProvider: (m) => new FakeProvider(m, answerFor),
    });
    // 쉼표 하나 차이(정답 '모형, 1971' / AI '모형 1971') → 14글자 중 1글자 틀림
    expect(reports[0]!.summary).toMatchObject({ tagN: 2, tagPrecision: 3 / 6, tagRecall: 3 / 3, ocrN: 1, ocr: 13 / 14, domainAcc: 1 });
    const report: EvalReport = { startedAt: 'x', finishedAt: 'x', photos: photos.map(({ image: _i, thumbnail, ...rest }) => ({ ...rest, thumbnailBase64: thumbnail.toString('base64') })), skippedFiles: skipped, combos: reports };
    const table = summaryTable(report);
    expect(table).toContain('✔100%'); // 분야
    expect(table).toContain('✘50%'); // 태그 정확
    const html = htmlReport(report, vocab);
    expect(html).toContain('class="chip hit"');
    expect(html).toContain('class="chip miss"');
    expect(comparisonText(report)).toMatch(/정답\s+태그 콘크리트, 계단실/);
  });

  it('모델이 없는 조합은 건너뛰고, 오류는 사진별로 기록', async () => {
    const { photos } = await setup(false);
    const reports = await runEval(photos, defaultCombos('qwen3-vl:2b', { models: ['qwen3-vl:2b', 'qwen3-vl:2b-instruct'], exhibitionPx: 1280 }), {
      vocab,
      analyzeMaxPx: 1024,
      makeProvider: (m) =>
        m.endsWith('-instruct')
          ? new FakeProvider(m, answerFor, 'model_missing')
          : new FakeProvider(m, (_r, n) => (n === 1 ? new AnalysisError('timeout', '120초 안에 답이 없었습니다') : answerFor(_r))),
    });
    expect(reports.map((r) => r.skipped)).toEqual([null, null, 'qwen3-vl:2b-instruct 모델 없음', 'qwen3-vl:2b-instruct 모델 없음']);
    expect(reports[0]!.runs[0]).toMatchObject({ ok: false, errorCode: 'timeout', error: '시간 초과: 120초 안에 답이 없었습니다' });
    expect(reports[0]!.summary).toMatchObject({ failed: 1, succeeded: 1 });
    const report: EvalReport = { startedAt: 'x', finishedAt: 'x', photos: photos.map(({ image: _i, thumbnail, ...rest }) => ({ ...rest, thumbnailBase64: thumbnail.toString('base64') })), skippedFiles: [], combos: reports };
    expect(summaryTable(report)).toContain('건너뜀 — qwen3-vl:2b-instruct 모델 없음');
    expect(comparisonText(report)).toContain('✘ 시간 초과');
  });

  it('--tune: 실패 이유와 끊기기 직전 글이 보고서에 나온다', async () => {
    const { photos } = await setup(false);
    const combos = tuneCombos('qwen3-vl:2b-instruct', { exhibitionPx: 1280, numCtx: 8192, numPredict: { 건축: 512, 전시: 1536 } });
    const providers: FakeProvider[] = [];
    const reports = await runEval(photos, combos, {
      vocab,
      analyzeMaxPx: 1024,
      makeProvider: (m) => {
        const n = providers.length;
        const p = new FakeProvider(m, (req) =>
          n === 0 && !req.system.includes('전시 관람')
            ? new AnalysisError('repetition', '같은 말을 연달아 써서 3.2초에 끊었습니다: "노출콘크리트" (다시 시도해도 반복)', { partial: '{"standard_tags":["노출콘크리트","노출콘크리트","노출콘크리트"' })
            : answerFor(req),
        );
        providers.push(p);
        return p;
      },
    });
    // 조합마다 설정이 실제로 다르게 보내졌다
    expect(providers.map((p) => p.calls[0]!.settings?.numCtx)).toEqual([16384, 8192, 8192, 8192]);
    expect(providers.map((p) => p.calls[0]!.repetitionGuard)).toEqual([false, true, true, true]);
    expect(providers[3]!.calls[0]!.settings?.repeatPenalty).toBe(1.1);
    expect(reports[0]!.runs[0]).toMatchObject({ ok: false, errorCode: 'repetition', partial: expect.stringContaining('노출콘크리트') });
    expect(reports[0]!.summary!.failures).toEqual({ repetition: 1 });

    const report: EvalReport = { startedAt: 'x', finishedAt: 'x', photos: photos.map(({ image: _i, thumbnail, ...rest }) => ({ ...rest, thumbnailBase64: thumbnail.toString('base64') })), skippedFiles: [], combos: reports };
    expect(summaryTable(report)).toContain('1 (말 반복1)');
    expect(comparisonText(report)).toContain('끊긴 글 끝:');
    const html = htmlReport(report, vocab);
    expect(html).toContain('끊기기 직전 AI 가 쓴 글');
    expect(html).toContain('기억 16384 · 상한 없음 · 반복 감지 없음');
    expect(html).toContain('건축 768px');
    expect(html).toContain('<th>건축 평균</th><th>전시 평균</th>');
  });

  it('Ollama 가 꺼지면 그 조합은 바로 멈춘다', async () => {
    const { photos } = await setup(false);
    const p = new FakeProvider('qwen3-vl:2b', () => new AnalysisError('ollama_unreachable', '연결할 수 없습니다'));
    const reports = await runEval(photos, defaultCombos('qwen3-vl:2b', { models: ['qwen3-vl:2b'], exhibitionPx: 1280 }).slice(0, 1), {
      vocab,
      analyzeMaxPx: 1024,
      makeProvider: () => p,
    });
    expect(reports[0]!.runs).toHaveLength(1);
  });
});

describe('보고서 세부', () => {
  it('한글은 2칸으로 맞춘다', () => {
    expect(displayWidth('2b · 태그막기')).toBe(13);
    expect(displayWidth('abc')).toBe(3);
  });

  it('HTML 에 넣는 글자는 안전하게 바꾼다', () => {
    const report: EvalReport = {
      startedAt: '2026-12-04T10:00:00.000Z',
      finishedAt: 'x',
      photos: [{ file: '<b>x</b>.jpg', domain: '건축', domainSource: '기본값', expected: null, thumbnailBase64: '' }],
      skippedFiles: [],
      combos: [],
    };
    const html = htmlReport(report, vocab);
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;.jpg');
    expect(html).not.toContain('<b>x</b>');
  });
});
