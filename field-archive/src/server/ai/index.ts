import type { AppConfig } from '../config';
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

export { analyzePhoto } from './analyze';
export { AnalysisError, ERROR_LABEL, errorCodeFromStored } from './errors';
