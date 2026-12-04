/**
 * 사진 한 장 분석: 지시문 고르기 → 사진 줄이기 → AI 에 묻기 → 답 검사(깨지면 1번 더) → 답 정리
 */
import type { AnalysisResult } from '../db/repo/photos';
import type { Domain, Vocabulary } from '../vocab/vocabulary';
import { AnalysisError } from './errors';
import { analyzeMaxPxFor, prepareAnalysisImage } from './image';
import { postprocess } from './postprocess';
import { buildPrompt } from './prompts';
import type { VisionProvider, VisionStats } from './provider';
import { buildResponseSchema, parseRawAnalysis } from './schema';

export interface AnalyzeOptions {
  /** 표준 태그를 단어장 안에서만 고르게 양식으로 막기 (기본: 막음) */
  restrictTags?: boolean;
  /** 답 양식이 깨졌을 때 다시 묻는 횟수 (기본 1) */
  parseRetries?: number;
  analyzeMaxPx: number;
  analyzeMaxPxText: number;
  signal?: AbortSignal;
}

export interface AnalyzeOutcome {
  result: AnalysisResult;
  /** AI 에 물어본 횟수 */
  attempts: number;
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
  const prompt = buildPrompt(bookDomain, vocab);
  const schema = buildResponseSchema(opts.restrictTags === false ? null : vocab.allTags());
  const maxAttempts = 1 + Math.max(0, opts.parseRetries ?? 1);

  let lastReason = '';
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const res = await provider.analyze(
      { system: prompt.system, user: prompt.user, imageBase64: prepared.base64, schema },
      opts.signal,
    );
    const parsed = parseRawAnalysis(res.text);
    if (parsed.ok) {
      return {
        result: postprocess(parsed.value, vocab, bookDomain),
        attempts: attempt,
        stats: res.stats,
        image: { width: prepared.width, height: prepared.height, bytes: prepared.bytes },
        rawText: res.text,
      };
    }
    lastReason = parsed.reason;
  }
  throw new AnalysisError('parse_error', `${maxAttempts}번 시도했지만 ${lastReason}`);
}
