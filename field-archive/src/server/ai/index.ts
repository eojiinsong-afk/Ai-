import type { AppConfig } from '../config';
import type { AnalyzeOptions } from './analyze';
import { GeminiProvider } from './gemini';
import { OllamaProvider } from './ollama';
import type { VisionProvider } from './provider';

/** 설정에 맞는 AI 연결을 만든다: GEMINI_API_KEY 가 있으면 Gemini, 없으면 Ollama */
export function createProvider(config: AppConfig, overrides: { model?: string; ollamaOnly?: boolean } = {}): VisionProvider {
  if (config.gemini?.apiKey && !overrides.ollamaOnly)
    return new GeminiProvider({ apiKey: config.gemini.apiKey, model: overrides.model ?? config.gemini.model, baseUrl: config.gemini.baseUrl, timeoutMs: Math.max(config.ai.timeoutMs, 180_000), temperature: config.ai.temperature });
  return new OllamaProvider({
    host: config.ai.ollamaHost,
    model: overrides.model ?? config.ai.model,
    keepAlive: config.ai.keepAlive,
    numCtx: config.ai.numCtx,
    temperature: config.ai.temperature,
    think: config.ai.think,
    timeoutMs: config.ai.timeoutMs,
  });
}

/** 지금 쓰는 분석 엔진 (화면 배지·시작 로그·/api/config 용) */
export interface EngineInfo {
  provider: 'gemini' | 'ollama';
  model: string;
  /** 'ENGINE: GEMINI · gemini-3.5-flash-lite' */
  label: string;
}
export function engineInfo(config: AppConfig): EngineInfo {
  const gemini = !!config.gemini?.apiKey;
  const model = gemini ? config.gemini.model : config.ai.model;
  return { provider: gemini ? 'gemini' : 'ollama', model, label: `ENGINE: ${gemini ? 'GEMINI' : 'OLLAMA'} · ${model}` };
}

/** 설정(.env)에 맞는 분석 옵션 — 시험 명령과 분석 대기열이 같이 쓴다. Gemini 면 사진을 긴 변 1280px 까지 보낸다 */
export function analyzeOptionsFrom(config: AppConfig): AnalyzeOptions {
  const gemini = !!config.gemini?.apiKey;
  return {
    analyzeMaxPx: gemini ? config.gemini.maxPx : config.image.analyzeMaxPx,
    analyzeMaxPxText: gemini ? Math.max(config.gemini.maxPx, config.image.analyzeMaxPxText) : config.image.analyzeMaxPxText,
    numPredict: config.ai.numPredict,
    repetitionGuard: config.ai.repetitionGuard,
    repeatPenalty: config.ai.repeatPenalty,
    fieldLimits: true,
  };
}

export { analyzePhoto } from './analyze';
export { AnalysisError, ERROR_LABEL, errorCodeFromStored } from './errors';

export { GeminiClient, GeminiProvider } from './gemini';
