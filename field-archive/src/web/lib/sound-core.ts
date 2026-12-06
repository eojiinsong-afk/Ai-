/** 효과음 설정값과 순수 계산 (브라우저 없이 시험할 수 있게 따로 둔다) */
export const SOUND_KEY = 'far.sound';
export type SoundName = 'tick' | 'blip' | 'sweep';

/** 저장된 값 읽기 — 처음엔 켬 */
export const parseSoundPref = (v: string | null | undefined) => v !== 'off';

/** 같은 소리가 너무 자주 겹치지 않게 (마우스를 빨리 움직일 때) */
export const MIN_GAP_MS: Record<SoundName, number> = { tick: 35, blip: 70, sweep: 260 };
export function shouldPlay(last: number | undefined, now: number, name: SoundName): boolean {
  return last === undefined || now - last >= MIN_GAP_MS[name];
}

/** 소리마다의 음색 값 (시험에서 범위를 확인한다: 짧고 작게) */
export const VOICES = {
  tick: { freq: 2600, dur: 0.028, gain: 0.07, noise: 0.05 },
  blip: { from: 210, to: 92, dur: 0.075, gain: 0.08 },
  sweep: { from: 280, to: 3200, dur: 0.38, gain: 0.035, q: 9 },
} as const;

