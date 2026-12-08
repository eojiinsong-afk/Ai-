/**
 * 사진 한 장 분석: 지시문 고르기 → 사진 줄이기 → AI 에 묻기 → 답 검사 → 답 정리
 *
 * 다시 묻는 경우 (모두 합쳐 최대 1번 더):
 *  - 답 양식이 깨짐 → 같은 방식으로 한 번 더
 *  - 말 반복으로 끊김 / 답 길이 상한에 닿음 → "짧게" 지시와 살짝 다른 설정으로 한 번 더
 * 시간 초과는 다시 묻지 않는다 (또 120초를 기다리게 되므로).
 */
import { createHash } from 'node:crypto';
import type { AnalysisResult } from '../db/repo/photos';
import type { Domain, Vocabulary } from '../vocab/vocabulary';
import { AnalysisError } from './errors';
import { analyzeMaxPxFor, prepareAnalysisImage } from './image';
import { postprocess } from './postprocess';
import { buildPrompt } from './prompts';
import type { GenerationSettings, VisionProvider, VisionStats } from './provider';
import { buildSlotSchema, fieldLimitsFor, parseRawAnalysis, type RawAnalysis, salvageTruncated } from './schema';

/** 짧게 다시 시도할 때의 무작위성 — 같은 반복 고리에 다시 빠지지 않게 조금 높인다 */
export const SHORT_RETRY_TEMPERATURE = 0.5;

export interface AnalyzeOptions {
  /** 객관식 칸을 단어장 단어 안에서만 고르게 양식으로 막기 (기본: 막음) */
  restrictTags?: boolean;
  /** 실패했을 때 다시 묻는 횟수 (기본 1) */
  parseRetries?: number;
  analyzeMaxPx: number;
  analyzeMaxPxText: number;
  /** 분야별 답 길이 상한 (토큰). 없으면 상한 없음 */
  numPredict?: Record<Domain, number> | null;
  /** AI 가 한 번에 기억하는 양. 없으면 연결의 기본값 */
  numCtx?: number;
  /** 반복 억제값. 없으면 보내지 않음 */
  repeatPenalty?: number | null;
  /** 말 반복 감지기 (기본: 켬) */
  repetitionGuard?: boolean;
  /** 칸별 글자 수 상한 (기본: 켬) */
  fieldLimits?: boolean;
  /** 지시문 뒤에 덧붙일 글 (AI 훈련 패널의 규칙·금지어·고정 예시) — 사진마다 새로 읽는다 */
  extraSystem?: () => string;
  /** AI 가 쓰는 글을 실시간으로 받기 */
  onText?: (chunk: string, kind: 'answer' | 'thinking') => void;
  /** 다시 시도를 시작할 때 알림 */
  onRetry?: (reason: RetryReason, attempt: number) => void;
  signal?: AbortSignal;
}

export type RetryReason = 'parse_error' | 'repetition' | 'too_long';

export interface AnalyzeOutcome {
  result: AnalysisResult;
  /** AI 에 물어본 횟수 */
  attempts: number;
  /** 다시 물었다면 그 이유 */
  retryReason: RetryReason | null;
  /** 답 길이 상한에서 끊긴 답의 앞부분을 살려 쓴 경우 */
  truncated: boolean;
  stats: VisionStats;
  image: { width: number; height: number; bytes: number };
  /** AI 가 준 답 그대로 (평가·문제 확인용) */
  rawText: string;
}

/**
 * @param image 똑바로 세운 저장본(WebP 등)
 * @param bookDomain 책의 분야 — 지시문과 사진 크기를 정한다
 */
export async function analyzePhoto(
  provider: VisionProvider,
  vocab: Vocabulary,
  image: Buffer,
  bookDomain: Domain,
  opts: AnalyzeOptions,
): Promise<AnalyzeOutcome> {
  const prepared = await prepareAnalysisImage(image, analyzeMaxPxFor(bookDomain, opts));
  const restrict = opts.restrictTags !== false;
  const useLimits = opts.fieldLimits !== false;
  const numPredict = opts.numPredict?.[bookDomain];
  const maxAttempts = 1 + Math.max(0, opts.parseRetries ?? 1);
  // 사진마다 단어 목록의 시작 자리를 바꾼다 (같은 사진은 늘 같은 순서)
  const seed = createHash('sha1').update(image).digest().readUInt32BE(0);

  const extra = (() => {
    try {
      return opts.extraSystem?.().trim() ?? '';
    } catch {
      return '';
    }
  })();
  const requestFor = (short: boolean) => {
    const limits = useLimits ? fieldLimitsFor(bookDomain, short) : undefined;
    const prompt = buildPrompt(bookDomain, vocab, { ocrMax: limits?.ocr, short, seed });
    const settings: GenerationSettings = {};
    if (opts.numCtx) settings.numCtx = opts.numCtx;
    if (numPredict) settings.numPredict = numPredict;
    if (opts.repeatPenalty) settings.repeatPenalty = opts.repeatPenalty;
    if (short) settings.temperature = SHORT_RETRY_TEMPERATURE;
    return {
      system: extra ? `${prompt.system}\n\n${extra}` : prompt.system,
      user: prompt.user,
      imageBase64: prepared.base64,
      schema: buildSlotSchema(bookDomain, vocab, restrict, limits, seed),
      settings,
      repetitionGuard: opts.repetitionGuard !== false,
      onText: opts.onText,
    };
  };

  let short = false;
  let retryReason: RetryReason | null = null;
  let lastError: AnalysisError | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (opts.signal?.aborted) throw new AnalysisError('timeout', '요청이 중단되었습니다');
    if (attempt > 1 && retryReason) opts.onRetry?.(retryReason, attempt);
    let res;
    try {
      res = await provider.analyze(requestFor(short), opts.signal);
    } catch (err) {
      if (err instanceof AnalysisError && err.code === 'repetition' && attempt < maxAttempts) {
        lastError = err;
        retryReason = 'repetition';
        short = true;
        continue;
      }
      if (err instanceof AnalysisError && err.code === 'repetition' && attempt > 1) {
        throw new AnalysisError('repetition', `${err.detail} (다시 시도해도 반복)`, { partial: err.partial, thinking: err.thinking });
      }
      throw err;
    }

    const done = (value: RawAnalysis, truncated: boolean): AnalyzeOutcome => ({
      result: postprocess(value, vocab, bookDomain),
      attempts: attempt,
      retryReason: attempt > 1 ? retryReason : null,
      truncated,
      stats: res.stats,
      image: { width: prepared.width, height: prepared.height, bytes: prepared.bytes },
      rawText: res.text,
    });

    const parsed = parseRawAnalysis(res.text);
    if (parsed.ok) return done(parsed.value, false);

    if (res.stats.doneReason === 'length') {
      // 설명 칸 중간에서 끊겼다면 앞 칸은 살려 쓴다
      const salvaged = salvageTruncated(res.text);
      if (salvaged) return done(salvaged, true);
      lastError = new AnalysisError(
        'too_long',
        `답 길이 상한(${numPredict ?? '?'}토큰)까지 쓰고도 답을 끝내지 못했습니다 (${res.text.length}자)`,
        { partial: res.text, thinking: res.thinking },
      );
      retryReason = 'too_long';
      short = true;
      continue;
    }

    lastError = new AnalysisError('parse_error', `${maxAttempts}번 시도했지만 ${parsed.reason}`, { partial: res.text, thinking: res.thinking });
    retryReason = 'parse_error';
  }
  throw lastError ?? new AnalysisError('provider_error', '알 수 없는 이유로 분석하지 못했습니다');
}
