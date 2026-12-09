/** 효과음·배경음 설정값과 순수 계산 (브라우저 없이 시험할 수 있게 따로 둔다) */
export const SOUND_KEY = 'far.sound';
export const BGM_KEY = 'far.bgm';
/**
 * 15단계: 타자기 소리
 *  tick 클릭 = 글쇠 한 번 · key 글자 입력 = 가벼운 글쇠 · blip 사진 위 = 아주 살짝 · sweep 더미 사진 = 종이 롤러 드르륵
 *  lock 분석 시작 = 글쇠 두 번 · confirm 한 장 끝 = 스페이스바 · complete 전체 끝 = 캐리지 리턴 + 종
 */
export type SoundName = 'tick' | 'key' | 'blip' | 'sweep' | 'lock' | 'confirm' | 'complete';

/** 효과음: 처음엔 켬 / 배경음: 처음엔 끔 (켜야만 난다) */
export const parseSoundPref = (v: string | null | undefined) => v !== 'off';
export const parseBgmPref = (v: string | null | undefined) => v === 'on';

/** 같은 소리가 너무 자주 겹치지 않게 (마우스를 빨리 움직일 때) */
export const MIN_GAP_MS: Record<SoundName, number> = { tick: 35, key: 25, blip: 90, sweep: 260, lock: 120, confirm: 120, complete: 1500 };
export function shouldPlay(last: number | undefined, now: number, name: SoundName): boolean {
  return last === undefined || now - last >= MIN_GAP_MS[name];
}

/** 소리마다의 음색 값 — 기계식 타자기: 글쇠가 종이를 때리는 '탁' (몸통 쿵 + 마른 딸깍) */
export const VOICES = {
  /** 클릭: 글쇠 한 번 — 몸통 '탁' + 활자 딸깍 */
  tick: { body: 210, click: 2600, dur: 0.035, gain: 0.34 },
  /** 글자 입력: 조금 가볍게 */
  key: { body: 240, click: 3000, dur: 0.03, gain: 0.22 },
  /** 사진 위: 손끝이 글쇠에 닿는 정도 */
  blip: { body: 260, click: 3400, dur: 0.02, gain: 0.11 },
  /** 더미 사진 위: 종이 롤러(플래튼)가 드르륵 — 작은 딸깍이 빨라졌다 느려진다 */
  sweep: { clicks: 9, dur: 0.24, gain: 0.14 },
  /** 분석 시작: 글쇠 두 번 */
  lock: { gap: 0.085, gain: 0.3 },
  /** 한 장 끝: 스페이스바 — 낮고 넓은 '턱' */
  confirm: { body: 120, click: 1500, dur: 0.06, gain: 0.36 },
  /** 전체 끝: 캐리지 리턴 드르륵 + 종 '띵' */
  complete: { bell: 2093, ratchet: 14, dur: 1.6, gain: 0.3 },
} as const;

/* ── 배경음 (시티팝 / 펑크) ── */
export const BGM_BPM = 108;
export const STEPS = 16;
/** 16분음표 한 칸의 길이(초) */
export const secondsPerStep = (bpm = BGM_BPM) => 60 / bpm / 4;

/** 한 마디(16칸) 무늬. 1 = 친다 */
export const PATTERN = {
  kick: [1, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 1, 0],
  snare: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0],
  hat: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1],
  openHat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0],
  /** 기타 커팅 (짧게 끊는 16분 엇박) */
  guitar: [0, 0, 1, 0, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0],
  /** 전자 피아노 (엇박 컴핑) */
  keys: [0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0],
} as const;
export type Voice = keyof typeof PATTERN;

/** 베이스 줄 (반음 단위, 근음 기준 · null = 쉼). 옥타브를 뛰는 펑크 베이스 */
export const BASS_LINE: ReadonlyArray<number | null> = [0, null, 12, null, null, 0, null, 10, 0, null, 12, 7, null, 5, null, 7];

/**
 * 4마디 화음 진행 (근음 Hz + 화음 반음 구성): IVmaj7 → iii7 → ii9 → V13 (C장조, 시티팝에 흔한 진행)
 * 근음은 베이스 음역(옥타브 2)
 */
export const CHORDS = [
  { name: 'Fmaj7', root: 87.31, tones: [0, 4, 7, 11] },
  { name: 'Em7', root: 82.41, tones: [0, 3, 7, 10] },
  { name: 'Dm9', root: 73.42, tones: [0, 3, 10, 14] },
  { name: 'G13', root: 98.0, tones: [0, 4, 10, 21] },
] as const;

/** 지금 칸에서 칠 소리들. 첫 두 마디는 피아노 없이 시작, 8마디마다 마지막 박을 비워 숨 고르기 */
export function voicesAt(step: number, bar: number): Voice[] {
  const s = ((step % STEPS) + STEPS) % STEPS;
  const out: Voice[] = [];
  for (const v of Object.keys(PATTERN) as Voice[]) {
    if (!PATTERN[v][s]) continue;
    if (v === 'keys' && bar < 2) continue;
    if (bar % 8 === 7 && s >= 12 && v !== 'snare' && v !== 'keys') continue;
    out.push(v);
  }
  return out;
}
/** 하이햇 세기: 정박(8분)은 세게, 사이(16분)는 약하게 */
export const hatAccent = (step: number) => (step % 2 === 0 ? 1 : 0.45);
export const chordAt = (bar: number) => CHORDS[((bar % CHORDS.length) + CHORDS.length) % CHORDS.length]!;
/** 그 칸의 베이스 음 (Hz) — 쉬는 칸이면 null */
export function bassNoteAt(step: number, bar: number): number | null {
  const semi = BASS_LINE[((step % STEPS) + STEPS) % STEPS];
  if (semi === null || semi === undefined) return null;
  return chordAt(bar).root * 2 ** (semi / 12);
}
