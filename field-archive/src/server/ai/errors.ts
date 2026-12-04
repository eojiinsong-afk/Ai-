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
  | 'provider_error'; // 그 밖의 AI 쪽 오류

export const ERROR_LABEL: Record<AnalysisErrorCode, string> = {
  ollama_unreachable: 'Ollama 미실행',
  model_missing: '모델 미설치',
  timeout: '시간 초과',
  parse_error: '답 양식 오류',
  image_error: '사진 오류',
  provider_error: 'AI 오류',
};

export const ERROR_HINT: Record<AnalysisErrorCode, string> = {
  ollama_unreachable: 'Ollama 앱을 실행한 뒤 "실패한 사진 모두 재시도"를 눌러 주세요',
  model_missing: '터미널에서 ollama pull 로 모델을 받은 뒤 다시 시도해 주세요',
  timeout: 'AI 예열 버튼을 누르거나 잠시 뒤 다시 시도해 주세요',
  parse_error: '다시 시도하면 대부분 해결됩니다',
  image_error: '사진 파일을 확인해 주세요',
  provider_error: '잠시 뒤 다시 시도해 주세요',
};

export class AnalysisError extends Error {
  constructor(
    public readonly code: AnalysisErrorCode,
    public readonly detail: string,
  ) {
    super(`${ERROR_LABEL[code]}: ${detail}`);
    this.name = 'AnalysisError';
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
