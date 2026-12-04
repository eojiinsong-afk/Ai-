/**
 * 정확도·속도 시험 실행 — 조합(모델 × 태그 막기/자유 × 사진 크기)마다
 * 예열한 뒤 시험 사진을 한 장씩 차례로 분석하고 기록한다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { type AnalyzeOptions, analyzePhoto, type RetryReason } from '../ai/analyze';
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
  /** 건축 사진을 보낼 크기 (없으면 설정값) */
  architecturePx?: number;
  /** 이 조합만의 AI 설정 (없으면 설정(.env)값) */
  settings?: ComboSettings;
}

/** 설정 비교(--tune)용: 조합마다 바꿔 보는 AI 설정 */
export interface ComboSettings {
  numCtx: number;
  numPredict: Record<Domain, number> | null;
  repetitionGuard: boolean;
  fieldLimits: boolean;
  repeatPenalty: number | null;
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
  /** 사진 읽기 / 글 쓰기 시간, 초당 토큰 */
  promptMs?: number | null;
  evalMs?: number | null;
  tokensPerSec?: number | null;
  retryReason?: RetryReason | null;
  /** 답 길이 상한에서 끊긴 답의 앞부분을 살려 씀 */
  truncated?: boolean;
  /** 실패했을 때 끊기기 직전까지 AI 가 쓴 글 */
  partial?: string;
  thinking?: string;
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
  /** 설정(.env)에서 온 분석 옵션 (답 길이 상한, 반복 감지 등) */
  baseOptions?: Partial<AnalyzeOptions>;
  log?: (line: string) => void;
}

/**
 * 설정 비교 4조합 (--tune): 모델·태그막기는 고정하고 설정만 바꾼다.
 *  ① 지금 설정: 맥북 에어 첫 시험 때 그대로 (기억 16384, 상한·반복 감지 없음)
 *  ② 안전 설정: 반복 감지 + 답 길이 상한 + 칸별 글자 수 상한 + 기억 8192
 *  ③ ② + 건축 사진 768px
 *  ④ ② + 반복 억제 1.1
 */
export function tuneCombos(
  model: string,
  opts: { exhibitionPx: number; numCtx: number; numPredict: Record<Domain, number> },
): Combo[] {
  const safe: ComboSettings = { numCtx: opts.numCtx, numPredict: opts.numPredict, repetitionGuard: true, fieldLimits: true, repeatPenalty: null };
  const base = { model, restrictTags: true, exhibitionPx: opts.exhibitionPx };
  return [
    { ...base, id: `${model}|tune-before`, label: '① 지금 설정', settings: { numCtx: 16384, numPredict: null, repetitionGuard: false, fieldLimits: false, repeatPenalty: null } },
    { ...base, id: `${model}|tune-safe`, label: '② 안전 설정', settings: safe },
    { ...base, id: `${model}|tune-768`, label: '③ 안전 · 건축768', architecturePx: 768, settings: safe },
    { ...base, id: `${model}|tune-penalty`, label: '④ 안전 · 반복억제1.1', settings: { ...safe, repeatPenalty: 1.1 } },
  ];
}

/** 조합 하나에 쓸 분석 옵션 */
export function comboOptions(combo: Combo, deps: Pick<RunnerDeps, 'analyzeMaxPx' | 'baseOptions'>): AnalyzeOptions {
  const s = combo.settings;
  return {
    ...deps.baseOptions,
    restrictTags: combo.restrictTags,
    analyzeMaxPx: combo.architecturePx ?? deps.analyzeMaxPx,
    analyzeMaxPxText: combo.exhibitionPx,
    ...(s
      ? { numCtx: s.numCtx, numPredict: s.numPredict, repetitionGuard: s.repetitionGuard, fieldLimits: s.fieldLimits, repeatPenalty: s.repeatPenalty }
      : {}),
  };
}

/**
 * 기본 조합: 설정의 모델 × 태그 막기/자유 (+ --sizes 면 전시 1024px 조합 추가).
 * --models a,b 로 여러 모델을 나란히 비교할 수 있다.
 */
export function defaultCombos(baseModel: string, opts: { models?: string[]; withSizes?: boolean; exhibitionPx: number }): Combo[] {
  const models = opts.models && opts.models.length ? opts.models : [baseModel];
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
        const out = await analyzePhoto(provider, deps.vocab, photo.image, photo.domain, comboOptions(combo, deps));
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
          promptMs: out.stats.promptMs ?? null,
          evalMs: out.stats.evalMs ?? null,
          tokensPerSec: out.stats.tokensPerSec ?? null,
          retryReason: out.retryReason,
          truncated: out.truncated,
        });
        const note = out.retryReason ? ` (${out.retryReason === 'repetition' ? '말 반복' : out.retryReason === 'too_long' ? '길이 초과' : '양식 오류'} 뒤 재시도 성공)` : '';
        log(`  ${pi + 1}/${photos.length} ${photo.file} — ${(wallMs / 1000).toFixed(1)}초 · ${out.result.title || '(제목 없음)'}${note}`);
      } catch (err) {
        const wallMs = Date.now() - started;
        const e = err instanceof AnalysisError ? err : new AnalysisError('provider_error', (err as Error).message);
        runs.push({
          file: photo.file,
          comboId: combo.id,
          ok: false,
          errorCode: e.code,
          error: e.message,
          wallMs,
          aiMs: null,
          loadMs: null,
          attempts: 0,
          outputTokens: null,
          partial: e.partial || undefined,
          thinking: e.thinking || undefined,
        });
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
          photoDomain: photo.domain,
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
