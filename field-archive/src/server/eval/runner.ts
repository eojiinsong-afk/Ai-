/**
 * 정확도·속도 시험 실행 — 조합(모델 × 태그 막기/자유 × 사진 크기)마다
 * 예열한 뒤 시험 사진을 한 장씩 차례로 분석하고 기록한다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { analyzePhoto } from '../ai/analyze';
import { AnalysisError, type AnalysisErrorCode } from '../ai/errors';
import type { VisionProvider } from '../ai/provider';
import type { AnalysisResult } from '../db/repo/photos';
import { processPhoto, UnsupportedFileError } from '../images/pipeline';
import type { HeicDecoderSetting } from '../images/decode-heic';
import type { Domain, Vocabulary } from '../vocab/vocabulary';
import { type AnswerRow, domainFromFolder } from './answer-key';
import { type ComboSummary, summarize } from './metrics';

export interface Combo {
  id: string;
  /** 표에 쓸 짧은 이름: "2b · 태그막기" */
  label: string;
  model: string;
  restrictTags: boolean;
  /** 전시 사진을 보낼 크기 (기본 1280) */
  exhibitionPx: number;
}

export interface EvalPhoto {
  file: string;
  /** 지시문을 고를 분야: 정답지 > 하위 폴더 이름 > 건축 */
  domain: Domain;
  domainSource: '정답지' | '폴더' | '기본값';
  expected: AnswerRow | null;
  /** 똑바로 세운 저장본 */
  image: Buffer;
  thumbnail: Buffer;
}

export interface EvalRun {
  file: string;
  comboId: string;
  ok: boolean;
  result?: AnalysisResult;
  errorCode?: AnalysisErrorCode;
  error?: string;
  /** 사진 한 장에 실제로 걸린 시간 */
  wallMs: number;
  aiMs: number | null;
  loadMs: number | null;
  attempts: number;
  outputTokens: number | null;
}

export interface ComboReport {
  combo: Combo;
  /** 실행하지 못했다면 그 이유 (예: 모델 없음) */
  skipped: string | null;
  warmupMs: number | null;
  runs: EvalRun[];
  summary: ComboSummary | null;
}

export interface EvalReport {
  startedAt: string;
  finishedAt: string;
  photos: Array<Omit<EvalPhoto, 'image' | 'thumbnail'> & { thumbnailBase64: string }>;
  skippedFiles: Array<{ file: string; reason: string }>;
  combos: ComboReport[];
}

export interface RunnerDeps {
  vocab: Vocabulary;
  makeProvider: (model: string) => VisionProvider;
  analyzeMaxPx: number;
  log?: (line: string) => void;
}

/** 기본 4조합: 모델 2종 × 태그 막기/자유 (+ --sizes 면 전시 1024px 조합 추가) */
export function defaultCombos(baseModel: string, opts: { models?: string[]; withSizes?: boolean; exhibitionPx: number }): Combo[] {
  const models =
    opts.models && opts.models.length
      ? opts.models
      : baseModel.endsWith('-instruct')
        ? [baseModel.replace(/-instruct$/, ''), baseModel]
        : [baseModel, `${baseModel}-instruct`];
  const short = (m: string) => m.split(':').slice(1).join(':') || m;
  const combos: Combo[] = [];
  for (const model of models) {
    for (const restrict of [true, false]) {
      combos.push({
        id: `${model}|${restrict ? 'restrict' : 'free'}|${opts.exhibitionPx}`,
        label: `${short(model)} · ${restrict ? '태그막기' : '태그자유'}`,
        model,
        restrictTags: restrict,
        exhibitionPx: opts.exhibitionPx,
      });
    }
    if (opts.withSizes && opts.exhibitionPx !== 1024) {
      combos.push({
        id: `${model}|restrict|1024`,
        label: `${short(model)} · 태그막기 · 전시1024`,
        model,
        restrictTags: true,
        exhibitionPx: 1024,
      });
    }
  }
  return combos;
}

/** 시험 사진을 읽어 똑바로 세운다 (한 번만, 모든 조합이 같은 사진을 씀) */
export async function loadEvalPhotos(
  samplesDir: string,
  files: string[],
  answers: AnswerRow[],
  image: { storeMaxPx: number; thumbPx: number; webpQuality: number; heicDecoder: HeicDecoderSetting; tmpDir: string },
): Promise<{ photos: EvalPhoto[]; skipped: Array<{ file: string; reason: string }> }> {
  const byFile = new Map(answers.map((a) => [a.file, a]));
  const photos: EvalPhoto[] = [];
  const skipped: Array<{ file: string; reason: string }> = [];
  for (const file of files) {
    try {
      const bytes = fs.readFileSync(path.join(samplesDir, file));
      const r = await processPhoto(bytes, path.basename(file), image);
      if (r.status !== 'processed') continue;
      const expected = byFile.get(file) ?? null;
      const fromFolder = domainFromFolder(file);
      photos.push({
        file,
        domain: expected?.domain ?? fromFolder ?? '건축',
        domainSource: expected?.domain ? '정답지' : fromFolder ? '폴더' : '기본값',
        expected,
        image: r.image,
        thumbnail: r.thumbnail.data,
      });
    } catch (err) {
      skipped.push({ file, reason: err instanceof UnsupportedFileError ? err.detection.reason : (err as Error).message });
    }
  }
  return { photos, skipped };
}

export async function runEval(photos: EvalPhoto[], combos: Combo[], deps: RunnerDeps): Promise<ComboReport[]> {
  const log = deps.log ?? (() => {});
  const reports: ComboReport[] = [];

  for (const [ci, combo] of combos.entries()) {
    log(`\n[${ci + 1}/${combos.length}] ${combo.label} (${combo.model})`);
    let provider: VisionProvider;
    try {
      provider = deps.makeProvider(combo.model);
    } catch (err) {
      reports.push({ combo, skipped: (err as Error).message, warmupMs: null, runs: [], summary: null });
      log(`  건너뜀: ${(err as Error).message}`);
      continue;
    }
    const status = await provider.status();
    if (status.state === 'not_running' || status.state === 'model_missing') {
      reports.push({ combo, skipped: status.message, warmupMs: null, runs: [], summary: null });
      log(`  건너뜀: ${status.message}`);
      continue;
    }

    let warmupMs: number | null = null;
    try {
      warmupMs = await provider.warmup();
      log(`  예열 ${(warmupMs / 1000).toFixed(1)}초`);
    } catch (err) {
      log(`  예열 실패: ${(err as Error).message}`);
    }

    const runs: EvalRun[] = [];
    for (const [pi, photo] of photos.entries()) {
      const started = Date.now();
      try {
        const out = await analyzePhoto(provider, deps.vocab, photo.image, photo.domain, {
          restrictTags: combo.restrictTags,
          analyzeMaxPx: deps.analyzeMaxPx,
          analyzeMaxPxText: combo.exhibitionPx,
        });
        const wallMs = Date.now() - started;
        runs.push({
          file: photo.file,
          comboId: combo.id,
          ok: true,
          result: out.result,
          wallMs,
          aiMs: out.stats.totalMs,
          loadMs: out.stats.loadMs,
          attempts: out.attempts,
          outputTokens: out.stats.outputTokens,
        });
        log(`  ${pi + 1}/${photos.length} ${photo.file} — ${(wallMs / 1000).toFixed(1)}초 · ${out.result.title || '(제목 없음)'}`);
      } catch (err) {
        const wallMs = Date.now() - started;
        const e = err instanceof AnalysisError ? err : new AnalysisError('provider_error', (err as Error).message);
        runs.push({ file: photo.file, comboId: combo.id, ok: false, errorCode: e.code, error: e.message, wallMs, aiMs: null, loadMs: null, attempts: 0, outputTokens: null });
        log(`  ${pi + 1}/${photos.length} ${photo.file} — ✘ ${e.message}`);
        // Ollama 가 꺼지면 이 조합은 더 돌려도 소용없다
        if (e.code === 'ollama_unreachable') break;
      }
    }

    const summary = summarize(
      runs.map((r) => {
        const photo = photos.find((p) => p.file === r.file)!;
        return {
          ok: r.ok,
          errorCode: r.errorCode,
          wallMs: r.wallMs,
          attempts: r.attempts,
          domain: r.result?.domain,
          tags: r.result ? [...r.result.tags, ...r.result.extraTags] : [],
          ocrText: r.result?.ocrText,
          expected: photo.expected ? { domain: photo.expected.domain, tags: photo.expected.tags, ocr: photo.expected.ocr } : null,
        };
      }),
      deps.vocab,
      warmupMs,
    );
    reports.push({ combo, skipped: null, warmupMs, runs, summary });
  }
  return reports;
}
