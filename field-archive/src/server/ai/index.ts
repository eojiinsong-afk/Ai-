import type { AppConfig } from '../config';
import type { AnalyzeOptions } from './analyze';
import { OllamaProvider } from './ollama';
import type { VisionProvider } from './provider';

/** 설정에 맞는 AI 연결을 만든다 (지금은 Ollama 만) */
export function createProvider(config: AppConfig, overrides: { model?: string } = {}): VisionProvider {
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

/** 설정(.env)에 맞는 분석 옵션 — 시험 명령과 분석 대기열이 같이 쓴다 */
export function analyzeOptionsFrom(config: AppConfig): AnalyzeOptions {
  return {
    analyzeMaxPx: config.image.analyzeMaxPx,
    analyzeMaxPxText: config.image.analyzeMaxPxText,
    numPredict: config.ai.numPredict,
    repetitionGuard: config.ai.repetitionGuard,
    repeatPenalty: config.ai.repeatPenalty,
    fieldLimits: true,
  };
}

export { analyzePhoto } from './analyze';
export { AnalysisError, ERROR_LABEL, errorCodeFromStored } from './errors';
