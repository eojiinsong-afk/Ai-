/**
 * AI 연결 틀 — 연결 방식(Ollama 등)을 바꿔 끼울 수 있게 나눠 둔다.
 * 외부 유료 AI 로 자동으로 넘어가는 일은 없다.
 */

export interface VisionRequest {
  system: string;
  user: string;
  /** JPEG 를 base64 로 */
  imageBase64: string;
  /** 답 양식 (JSON Schema) */
  schema: Record<string, unknown>;
}

export interface VisionStats {
  /** 전체 걸린 시간 */
  totalMs: number;
  /** 모델을 메모리에 올리는 데 걸린 시간 (예열돼 있으면 0 가까이) */
  loadMs: number | null;
  promptTokens: number | null;
  outputTokens: number | null;
}

export interface VisionResponse {
  text: string;
  stats: VisionStats;
}

export type ProviderState = 'ready' | 'loaded' | 'not_running' | 'model_missing' | 'error';

export interface ProviderStatus {
  state: ProviderState;
  /** 화면 배지에 쓸 한 줄 */
  message: string;
  model: string;
  version: string | null;
  /** 메모리에 올라가 있는지 (예열 상태) */
  loaded: boolean;
  /** 메모리에서 내려가는 시각 */
  loadedUntil: string | null;
}

export interface VisionProvider {
  readonly name: string;
  readonly model: string;
  analyze(req: VisionRequest, signal?: AbortSignal): Promise<VisionResponse>;
  status(): Promise<ProviderStatus>;
  /** 모델을 메모리에 미리 올린다. 돌려주는 값: 걸린 시간(ms) */
  warmup(): Promise<number>;
}
