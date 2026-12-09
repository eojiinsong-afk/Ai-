/**
 * 15단계: 타자기 효과음 + 배경음 스위치. 소리 파일 없이 브라우저 안의 신디사이저(Web Audio API)로 그때그때 만든다.
 *  · tick     : 클릭 — 글쇠 한 번 '탁'
 *  · key      : 글자 입력 — 가벼운 글쇠
 *  · blip     : 사진 위에 올라갈 때 — 아주 살짝
 *  · sweep    : 더미 사진 위 — 종이 롤러 드르륵
 *  · lock     : 분석 시작 — 글쇠 두 번
 *  · confirm  : 사진 한 장 분석 끝 — 스페이스바 '턱'
 *  · complete : 전체 분석 완료 — 캐리지 리턴 드르륵 + 종 '띵'
 * 효과음(SFX)·배경음(BGM)은 아래쪽 바에서 따로 끄고 켜며(MUTE 는 둘 다), 고른 값은 이 기기에 기억한다.
 */
import { create } from 'zustand';
import { type Engine, noiseHit, ready, strike, unlockAudio, whenUnlocked } from './audio-engine';
import { startBgm, stopBgm } from './bgm';
import { BGM_KEY, MIN_GAP_MS, parseBgmPref, parseSoundPref, shouldPlay, SOUND_KEY, type SoundName, VOICES } from './sound-core';

export { MIN_GAP_MS, parseSoundPref, shouldPlay, SOUND_KEY, type SoundName, unlockAudio, VOICES };

const read = (key: string, parse: (v: string | null) => boolean, fallback: boolean) => {
  try {
    return parse(localStorage.getItem(key));
  } catch {
    return fallback;
  }
};
const save = (key: string, on: boolean) => {
  try {
    localStorage.setItem(key, on ? 'on' : 'off');
  } catch {
    /* 이번 화면에서만 */
  }
};

interface AudioState {
  sfx: boolean;
  bgm: boolean;
  toggleSfx: () => void;
  toggleBgm: () => void;
  /** 둘 중 하나라도 켜져 있으면 모두 끄고, 모두 꺼져 있으면 효과음만 다시 켠다 */
  toggleMute: () => void;
}

const isBrowser = typeof window !== 'undefined';

export const useAudio = create<AudioState>((set, get) => ({
  sfx: isBrowser ? read(SOUND_KEY, parseSoundPref, true) : false,
  bgm: isBrowser ? read(BGM_KEY, parseBgmPref, false) : false,
  toggleSfx: () => {
    const sfx = !get().sfx;
    save(SOUND_KEY, sfx);
    set({ sfx });
    unlockAudio();
    if (sfx) play('tick', true);
  },
  toggleBgm: () => {
    const bgm = !get().bgm;
    save(BGM_KEY, bgm);
    set({ bgm });
    unlockAudio(); // 이 클릭 자체가 '사용자 동작'이라 바로 틀 수 있다
    if (bgm) whenUnlocked(() => startBgm());
    else stopBgm();
  },
  toggleMute: () => {
    const { sfx, bgm } = get();
    const anyOn = sfx || bgm;
    save(SOUND_KEY, !anyOn);
    save(BGM_KEY, false);
    set({ sfx: !anyOn, bgm: false });
    stopBgm();
    if (!anyOn) {
      unlockAudio();
      play('tick', true);
    }
  },
}));

/** 예전 이름 (효과음 켬/끔) */
export const useSound = () => {
  const on = useAudio((s) => s.sfx);
  const toggle = useAudio((s) => s.toggleSfx);
  return { on, toggle };
};

// 배경음이 켜진 채로 다시 열면: 첫 클릭 때 이어서 튼다 (브라우저가 그 전엔 소리를 막는다)
if (isBrowser) whenUnlocked(() => useAudio.getState().bgm && startBgm());

const last: Partial<Record<SoundName, number>> = {};

/** 소리 내기 — 꺼져 있거나 아직 첫 동작 전이면 조용히 넘어간다 */
export function play(name: SoundName, force = false) {
  if (!force && !useAudio.getState().sfx) return;
  if (force && name === 'complete' && !useAudio.getState().sfx && !useAudio.getState().bgm) return; // MUTE 면 완료음도 조용히
  const e = ready();
  if (!e) return;
  const now = performance.now();
  if (!shouldPlay(last[name], now, name)) return;
  last[name] = now;
  const t = e.ctx.currentTime + 0.003;
  voice(e, name, t);
}

/** 종이 롤러(플래튼) 드르륵: 작은 딸깍이 n 번 */
function ratchet(e: Engine, t: number, n: number, dur: number, gain: number) {
  for (let i = 0; i < n; i++) {
    const s = t + (dur * i) / n + Math.random() * 0.006;
    noiseHit(e, e.sfx, s, { type: 'bandpass', freq: 3600 + Math.random() * 900, q: 3, gain: gain * (0.6 + 0.4 * Math.sin((Math.PI * i) / n)), dur: 0.007 });
  }
}

/** 소리 하나를 t 초에 예약 (미리 듣기 파일 만들 때도 쓴다) */
export function voice(e: Engine, name: SoundName, t: number) {
  const c = e.ctx;
  if (name === 'tick' || name === 'key' || name === 'blip' || name === 'confirm') {
    const v = VOICES[name];
    strike(e, e.sfx, t, { ...v, release: name !== 'blip' });
  } else if (name === 'sweep') {
    const v = VOICES.sweep;
    ratchet(e, t, v.clicks, v.dur, v.gain);
  } else if (name === 'lock') {
    const v = VOICES.lock;
    strike(e, e.sfx, t, { ...VOICES.tick, gain: v.gain });
    strike(e, e.sfx, t + v.gap, { ...VOICES.tick, body: 190, gain: v.gain * 0.85 });
  } else {
    // 캐리지 리턴: 드르륵 당겨지고 → 끝에서 '쿵' → 종 '띵'
    const v = VOICES.complete;
    ratchet(e, t, v.ratchet, 0.38, 0.12);
    strike(e, e.sfx, t + 0.4, { body: 95, click: 900, dur: 0.07, gain: 0.32 });
    const bt = t + 0.44;
    for (const [mult, g] of [
      [1, 1],
      [2.76, 0.35],
      [5.4, 0.12],
    ] as const) {
      const o = c.createOscillator();
      o.type = 'sine';
      o.frequency.value = v.bell * mult;
      const gn = c.createGain();
      gn.gain.setValueAtTime(0.0001, bt);
      gn.gain.exponentialRampToValueAtTime(v.gain * g, bt + 0.004);
      gn.gain.exponentialRampToValueAtTime(0.0001, bt + v.dur / mult ** 0.5);
      o.connect(gn).connect(e.sfx);
      o.start(bt);
      o.stop(bt + v.dur + 0.05);
    }
  }
}

/** 클릭하면 틱 소리가 나는 것들 */
const CLICKABLE = 'button, a[href], [role="button"], [role="radio"], [role="tab"], [role="option"], label, summary';
/** 조준선이 올라가면 블립 (사진 더미 안에서는 스캔 스윕) */
const LOCKABLE = '[data-lock]';

/**
 * 화면 전체에 효과음을 단다: 클릭 → tick, 사진 위로 들어갈 때 → blip (더미 사진은 sweep).
 * 돌려준 함수로 뗀다.
 */
export function installUiSounds(): () => void {
  let hovered: Element | null = null;
  const down = (e: PointerEvent | KeyboardEvent) => {
    unlockAudio();
    if (e instanceof KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && !['checkbox', 'radio', 'range', 'button', 'submit', 'file'].includes((t as HTMLInputElement).type)) || t.isContentEditable);
      // 글 칸에서 글자를 치면 타자기 글쇠, 줄바꿈은 스페이스바 소리
      if (typing && !e.metaKey && !e.ctrlKey && !e.repeat) {
        if (e.key.length === 1 || e.key === 'Backspace') return play(e.key === ' ' ? 'confirm' : 'key');
        if (e.key === 'Enter') return play('confirm');
      }
      if (e.key !== 'Enter' && e.key !== ' ') return;
    }
    const el = e.target instanceof Element ? e.target.closest(CLICKABLE) : null;
    if (el && !(el as HTMLButtonElement).disabled) play('tick');
  };
  const over = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return;
    const el = e.target instanceof Element ? e.target.closest(LOCKABLE) : null;
    if (el === hovered) return;
    hovered = el;
    if (el) play(el.closest('.pile-item, .table-photo') ? 'sweep' : 'blip');
  };
  window.addEventListener('pointerdown', down, true);
  window.addEventListener('keydown', down, true);
  window.addEventListener('pointerover', over, { passive: true });
  window.addEventListener('drop', unlockAudio, true);
  return () => {
    window.removeEventListener('drop', unlockAudio, true);
    window.removeEventListener('pointerdown', down, true);
    window.removeEventListener('keydown', down, true);
    window.removeEventListener('pointerover', over);
  };
}
