/** 효과음·배경음 설정값과 순수 계산 (브라우저 없이 시험할 수 있게 따로 둔다) */
export const SOUND_KEY = 'far.sound';
export const BGM_KEY = 'far.bgm';
export type SoundName = 'tick' | 'blip' | 'sweep' | 'lock' | 'confirm' | 'complete';

/** 효과음: 처음엔 켬 / 배경음: 처음엔 끔 (켜야만 난다) */
export const parseSoundPref = (v: string | null | undefined) => v !== 'off';
export const parseBgmPref = (v: string | null | undefined) => v === 'on';

/** 같은 소리가 너무 자주 겹치지 않게 (마우스를 빨리 움직일 때) */
export const MIN_GAP_MS: Record<SoundName, number> = { tick: 35, blip: 70, sweep: 260, lock: 120, confirm: 120, complete: 1500 };
export function shouldPlay(last: number | undefined, now: number, name: SoundName): boolean {
  return last === undefined || now - last >= MIN_GAP_MS[name];
}

/**
 * 소리마다의 음색 값 — 인더스트리얼 / 미니멀 테크노 결: 짧고 단단한 타격 + 금속성 잡음.
 * 앞 단계보다 3~4배 크게, 마지막에 압축기(컴프레서)가 터지지 않게 잡아 준다.
 */
export const VOICES = {
  /** 클릭: 마른 사각파 틱 + 높은 잡음 '칙' */
  tick: { freq: 1900, dur: 0.035, gain: 0.26, noise: 0.16 },
  /** 조준: 짧은 킥처럼 '둥' 떨어지는 블립 */
  blip: { from: 170, to: 48, dur: 0.11, gain: 0.5 },
  /** 레이저 스캔: 필터가 위로 훑는 톱니파 + 잡음 */
  sweep: { from: 220, to: 4200, dur: 0.42, gain: 0.2, q: 11 },
  /** 스캔 시작(락온): 삑-삑 두 번 */
  lock: { freqs: [1250, 1875], dur: 0.05, gap: 0.075, gain: 0.16 },
  /** 사진 한 장 분석 끝: 금속성 '칭' */
  confirm: { freqs: [660, 990, 1485], dur: 0.16, gain: 0.18 },
  /** 전체 완료: 킥 + 단조 화음 찌르기 + 딜레이 꼬리 */
  complete: { kick: 150, chord: [220, 261.63, 329.63, 392], dur: 1.4, gain: 0.34 },
} as const;

/* ── 배경음 (미니멀 테크노 / 딥 앰비언트) ── */
export const BGM_BPM = 122;
export const STEPS = 16;
/** 16분음표 한 칸의 길이(초) */
export const secondsPerStep = (bpm = BGM_BPM) => 60 / bpm / 4;

/** 한 마디(16칸) 무늬. 1 = 친다 */
export const PATTERN = {
  kick: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0],
  hat: [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0],
  tick: [0, 1, 0, 1, 0, 1, 0, 0, 0, 1, 0, 1, 0, 1, 0, 1],
  bass: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0],
  chord: [0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0],
} as const;
export type Voice = keyof typeof PATTERN;

/** 베이스 음 (A1 기준, 4마디마다 바뀐다: A → A → F → G) */
export const BASS_ROOTS = [55, 55, 43.65, 49] as const;

/** 지금 칸에서 칠 소리들. 마디(bar)에 따라 조금씩 변한다 (4마디째엔 클랩, 첫 마디엔 화음 쉼) */
export function voicesAt(step: number, bar: number): Voice[] {
  const s = ((step % STEPS) + STEPS) % STEPS;
  const out: Voice[] = [];
  for (const v of Object.keys(PATTERN) as Voice[]) {
    if (!PATTERN[v][s]) continue;
    if (v === 'chord' && bar % 8 === 0) continue;
    out.push(v);
  }
  return out;
}
export const clapAt = (step: number, bar: number) => bar % 4 === 3 && (step === 4 || step === 12);
export const bassRoot = (bar: number) => BASS_ROOTS[Math.floor(bar / 4) % BASS_ROOTS.length]!;
