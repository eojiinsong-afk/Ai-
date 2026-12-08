/**
 * 12단계: 맥북 마이크 녹음 — 브라우저마다 다른 녹음 형식 고르기 (계산만, 시험 가능)
 *  Safari  → audio/mp4 (AAC)
 *  Chrome  → audio/webm;codecs=opus
 */
export const RECORDER_MIMES = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'] as const;

/** 이 브라우저가 녹음할 수 있는 첫 형식. 하나도 없으면 '' (브라우저 기본값에 맡김) */
export function pickRecorderMime(isSupported: (mime: string) => boolean): string {
  for (const m of RECORDER_MIMES) {
    try {
      if (isSupported(m)) return m;
    } catch {
      /* 일부 브라우저는 모르는 형식에 예외를 낸다 */
    }
  }
  return '';
}

/** 'audio/webm;codecs=opus' → 'audio/webm' (서버·Gemini 에 보낼 꼴). 비었으면 파일 이름 대신 webm 으로 본다 */
export function baseAudioMime(mime: string): string {
  const base = mime.split(';')[0]!.trim().toLowerCase();
  if (base === 'audio/x-m4a' || base === 'audio/aac' || base === 'audio/m4a') return 'audio/mp4';
  if (base === 'video/webm') return 'audio/webm';
  if (base === 'video/mp4') return 'audio/mp4';
  return base.startsWith('audio/') ? base : 'audio/webm';
}

/** 65 → '01:05' */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** 녹음을 못 할 때 사람 말로 */
export function micErrorText(err: unknown): string {
  const name = (err as { name?: string })?.name ?? '';
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return '마이크 사용이 거절되었습니다 — 주소창 왼쪽 자물쇠(또는 시스템 설정 → 개인정보 보호 → 마이크)에서 이 브라우저의 마이크를 허용해 주세요.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return '마이크를 찾지 못했습니다 — 맥북 내장 마이크나 이어폰 마이크가 연결되어 있는지 확인해 주세요.';
  if (name === 'NotReadableError') return '다른 앱이 마이크를 쓰고 있습니다 — 화상회의 앱 등을 닫고 다시 눌러 주세요.';
  if (name === 'NoMediaRecorder') return '이 브라우저는 녹음(MediaRecorder)을 지원하지 않습니다 — Chrome 이나 Safari 최신판에서 열어 주세요.';
  if (name === 'InsecureContext') return '녹음은 http://localhost 또는 https 주소에서만 됩니다 — 주소를 localhost:4310 으로 열어 주세요.';
  return `녹음을 시작하지 못했습니다 — ${(err as Error)?.message ?? String(err)}`;
}
