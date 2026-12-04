/**
 * AI 분석 오류 — 종류별로 나눠 한국어로 기록한다.
 * 데이터베이스에는 "라벨: 자세한 내용" 형태로 저장된다.
 */

export type AnalysisErrorCode =
  | 'ollama_unreachable' // Ollama 가 꺼져 있음
  | 'model_missing' // 모델이 설치되지 않음
  | 'timeout' // 시간 초과
  | 'parse_error' // 답 양식 오류
  | 'image_error' // 사진을 보낼 수 없음
  | 'repetition' // AI 가 같은 말을 되풀이해서 끊음
  | 'too_long' // 답 길이 상한까지 쓰고도 답을 끝내지 못함
  | 'slow' // 글을 아주 느리게 씀 (메모리 부족 의심)
  | 'provider_error'; // 그 밖의 AI 쪽 오류

export const ERROR_LABEL: Record<AnalysisErrorCode, string> = {
  ollama_unreachable: 'Ollama 미실행',
  model_missing: '모델 미설치',
  timeout: '시간 초과',
  parse_error: '답 양식 오류',
  image_error: '사진 오류',
  repetition: '말 반복',
  too_long: '길이 초과',
  slow: '너무 느림',
  provider_error: 'AI 오류',
};

export const ERROR_HINT: Record<AnalysisErrorCode, string> = {
  ollama_unreachable: 'Ollama 앱을 실행한 뒤 "실패한 사진 모두 재시도"를 눌러 주세요',
  model_missing: '터미널에서 ollama pull 로 모델을 받은 뒤 다시 시도해 주세요',
  timeout: '잠시 뒤 다시 시도해 주세요. 계속되면 npm run ai:try 사진 --live 로 원인을 확인할 수 있습니다',
  parse_error: '다시 시도하면 대부분 해결됩니다',
  image_error: '사진 파일을 확인해 주세요',
  repetition: 'AI 가 같은 말을 되풀이했습니다. 다시 시도해 보고, 계속되면 이 사진은 태그를 직접 붙여 주세요',
  too_long: '사진 속 글자가 아주 많은 사진입니다. 다시 시도해 주세요',
  slow: '맥 메모리가 부족할 수 있습니다. 다른 앱을 닫고 npm run doctor 로 확인해 주세요',
  provider_error: '잠시 뒤 다시 시도해 주세요',
};

/** 실패했을 때 남기는 단서: 끊기기 직전까지 AI 가 쓴 글 */
export interface FailureTrace {
  /** 답으로 쓰던 글 */
  partial?: string;
  /** 생각 모드로 쓰던 글 (생각하는 모델일 때) */
  thinking?: string;
}

export class AnalysisError extends Error {
  readonly partial: string;
  readonly thinking: string;
  constructor(
    public readonly code: AnalysisErrorCode,
    public readonly detail: string,
    trace: FailureTrace = {},
  ) {
    super(`${ERROR_LABEL[code]}: ${detail}`);
    this.name = 'AnalysisError';
    this.partial = trace.partial ?? '';
    this.thinking = trace.thinking ?? '';
  }

  /** 데이터베이스에 남길 문장 */
  get stored(): string {
    return this.message;
  }

  get hint(): string {
    return ERROR_HINT[this.code];
  }
}

/** 저장된 문장에서 오류 종류를 되찾는다 (화면 표시용) */
export function errorCodeFromStored(stored: string | null): AnalysisErrorCode | null {
  if (!stored) return null;
  for (const [code, label] of Object.entries(ERROR_LABEL)) {
    if (stored.startsWith(`${label}:`)) return code as AnalysisErrorCode;
  }
  return null;
}
