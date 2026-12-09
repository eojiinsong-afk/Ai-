import type { AppConfig } from '../config';
import type { AnalyzeOptions } from './analyze';
import { GeminiProvider } from './gemini';

/** 분석 엔진은 Gemini 하나. 키가 비어 있어도 만들어 두고, [키 설정] 으로 키가 들어오면 reconfigure 로 바로 쓴다 */
export function createProvider(config: AppConfig, overrides: { model?: string } = {}): GeminiProvider {
  return new GeminiProvider({
    apiKey: config.gemini.apiKey,
    model: overrides.model ?? config.gemini.model,
    baseUrl: config.gemini.baseUrl,
    timeoutMs: Math.max(config.ai.timeoutMs, 30_000),
    temperature: config.ai.temperature,
  });
}

/** 지금 쓰는 분석 엔진 (화면 배지·시작 로그·/api/config 용) */
export interface EngineInfo {
  provider: 'gemini';
  model: string;
  /** 키가 들어 있는지 */
  hasKey: boolean;
  /** 'ENGINE: GEMINI · gemini-3.5-flash-lite' */
  label: string;
}
export function engineInfo(config: AppConfig): EngineInfo {
  const model = config.gemini.model;
  return { provider: 'gemini', model, hasKey: !!config.gemini.apiKey, label: `ENGINE: GEMINI · ${model}` };
}

/** 설정(.env)에 맞는 분석 옵션 — 시험 명령과 분석 대기열이 같이 쓴다. 사진을 긴 변 GEMINI_MAX_PX(1280px) 까지 보낸다 */
export function analyzeOptionsFrom(config: AppConfig): AnalyzeOptions {
  return {
    analyzeMaxPx: config.gemini.maxPx,
    analyzeMaxPxText: Math.max(config.gemini.maxPx, config.image.analyzeMaxPxText),
    numPredict: config.ai.numPredict,
    repetitionGuard: config.ai.repetitionGuard,
    repeatPenalty: config.ai.repeatPenalty,
    fieldLimits: true,
  };
}

export { analyzePhoto } from './analyze';
export { AnalysisError, ERROR_LABEL, errorCodeFromStored } from './errors';

export { GeminiClient, GeminiProvider, NO_KEY_MESSAGE } from './gemini';
