/**
 * AI 연결 틀 — 14단계부터 실제 연결은 Google Gemini 하나뿐이다 (시험에서는 가짜 연결을 끼운다).
 */

export interface VisionRequest {
  system: string;
  user: string;
  /** JPEG 를 base64 로 */
  imageBase64: string;
  /** 답 양식 (JSON Schema) */
  schema: Record<string, unknown>;
  /** 이번 요청에만 쓰는 설정 (없으면 연결의 기본값) */
  settings?: GenerationSettings;
  /** 말 반복 감지기를 켤지 (켜면 반복이 보이는 즉시 끊고 'repetition' 오류) */
  repetitionGuard?: boolean;
  /** AI 가 쓰는 글을 받는 대로 알려 준다 (실시간 보기용) */
  onText?: (chunk: string, kind: 'answer' | 'thinking') => void;
}

export interface GenerationSettings {
  /** AI 가 한 번에 기억하는 양 (사진 + 지시문 + 답) */
  numCtx?: number;
  /** 답 길이 상한 (토큰) */
  numPredict?: number;
  temperature?: number;
  /** 반복 억제값 (1 보다 크면 같은 말을 덜 쓰게) */
  repeatPenalty?: number;
}

export interface VisionStats {
  /** 전체 걸린 시간 */
  totalMs: number;
  /** 모델을 메모리에 올리는 데 걸린 시간 (예열돼 있으면 0 가까이) */
  loadMs: number | null;
  promptTokens: number | null;
  outputTokens: number | null;
  /** 사진·지시문을 읽는 데 걸린 시간 */
  promptMs?: number | null;
  /** 답을 쓰는 데 걸린 시간 */
  evalMs?: number | null;
  /** 초당 쓴 토큰 수 */
  tokensPerSec?: number | null;
  /** 끝난 이유: 'stop' 정상, 'length' 답 길이 상한에 닿음 */
  doneReason?: string | null;
}

export interface VisionResponse {
  text: string;
  /** 생각 모드로 쓴 글 (있으면) */
  thinking?: string;
  stats: VisionStats;
}

/** no_key = Gemini API 키가 없음 */
export type ProviderState = 'ready' | 'loaded' | 'no_key' | 'model_missing' | 'error';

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
  /** 연결 확인(예열). 돌려주는 값: 걸린 시간(ms) */
  warmup(): Promise<number>;
  /** 키·모델을 껐다 켜지 않고 바꾼다 ([키 설정]) */
  reconfigure?(patch: { apiKey?: string; model?: string }): void;
}
