/**
 * 테크노 느낌의 UI 효과음 — 소리 파일 없이 브라우저 안의 신디사이저(Web Audio API)로 그때그때 만든다.
 *  · tick  : 클릭 — 아주 짧고 마른 퍼커시브 틱 (높은 사각파 + 잡음 한 조각, 25ms)
 *  · blip  : 사진 위에 조준선이 올라갈 때 — 낮게 떨어지는 짧은 블립
 *  · sweep : 레이저 스캔 — 필터가 위로 훑고 지나가는 소리
 * 브라우저 규칙상 첫 클릭(또는 키 입력) 뒤부터 소리가 난다. SOUND 버튼으로 끄고 켜며, 고른 값은 기억한다.
 */
import { create } from 'zustand';

import { MIN_GAP_MS, parseSoundPref, shouldPlay, SOUND_KEY, type SoundName, VOICES } from './sound-core';

export { MIN_GAP_MS, parseSoundPref, shouldPlay, SOUND_KEY, type SoundName, VOICES };

const read = () => {
  try {
    return parseSoundPref(localStorage.getItem(SOUND_KEY));
  } catch {
    return true;
  }
};

export const useSound = create<{ on: boolean; toggle: () => void }>((set, get) => ({
  on: typeof window === 'undefined' ? false : read(),
  toggle: () => {
    const on = !get().on;
    try {
      localStorage.setItem(SOUND_KEY, on ? 'on' : 'off');
    } catch {
      /* 이번 화면에서만 */
    }
    set({ on });
    if (on) play('tick', true);
  },
}));

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;
let unlocked = false;
const last: Partial<Record<SoundName, number>> = {};

function audio(): AudioContext | null {
  if (ctx) return ctx;
  const AC = (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) as typeof AudioContext | undefined;
  if (!AC) return null;
  try {
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.9;
    master.connect(ctx.destination);
  } catch {
    ctx = null;
  }
  return ctx;
}

/** 첫 사용자 동작에서 소리 장치를 깨운다 (브라우저 자동재생 규칙) */
export function unlockAudio() {
  if (unlocked) return;
  const c = audio();
  if (!c) return;
  unlocked = true;
  if (c.state === 'suspended') void c.resume().catch(() => {});
}

function noise(c: AudioContext): AudioBuffer {
  if (noiseBuf) return noiseBuf;
  noiseBuf = c.createBuffer(1, Math.floor(c.sampleRate * 0.05), c.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return noiseBuf;
}

/** 소리 내기 — 꺼져 있거나 아직 첫 동작 전이면 조용히 넘어간다 */
export function play(name: SoundName, force = false) {
  if (!force && !useSound.getState().on) return;
  if (!unlocked || !ctx || !master || ctx.state !== 'running') return;
  const now = performance.now();
  if (!shouldPlay(last[name], now, name)) return;
  last[name] = now;
  const c = ctx;
  const t = c.currentTime + 0.002;
  const out = c.createGain();
  out.connect(master);
  if (name === 'tick') {
    const v = VOICES.tick;
    const o = c.createOscillator();
    o.type = 'square';
    o.frequency.setValueAtTime(v.freq, t);
    o.frequency.exponentialRampToValueAtTime(v.freq * 0.45, t + v.dur);
    out.gain.setValueAtTime(v.gain, t);
    out.gain.exponentialRampToValueAtTime(0.0001, t + v.dur);
    o.connect(out);
    o.start(t);
    o.stop(t + v.dur + 0.01);
    // 잡음 한 조각 (높은 소리만 남겨 '칙' 하는 질감)
    const n = c.createBufferSource();
    n.buffer = noise(c);
    const hp = c.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 5000;
    const ng = c.createGain();
    ng.gain.setValueAtTime(v.noise, t);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + v.dur * 0.6);
    n.connect(hp).connect(ng).connect(master);
    n.start(t);
    n.stop(t + v.dur);
  } else if (name === 'blip') {
    const v = VOICES.blip;
    const o = c.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(v.from, t);
    o.frequency.exponentialRampToValueAtTime(v.to, t + v.dur);
    out.gain.setValueAtTime(0.0001, t);
    out.gain.exponentialRampToValueAtTime(v.gain, t + 0.006);
    out.gain.exponentialRampToValueAtTime(0.0001, t + v.dur);
    o.connect(out);
    o.start(t);
    o.stop(t + v.dur + 0.01);
  } else {
    const v = VOICES.sweep;
    const o = c.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = 55;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = v.q;
    bp.frequency.setValueAtTime(v.from, t);
    bp.frequency.exponentialRampToValueAtTime(v.to, t + v.dur);
    out.gain.setValueAtTime(0.0001, t);
    out.gain.exponentialRampToValueAtTime(v.gain, t + 0.04);
    out.gain.exponentialRampToValueAtTime(0.0001, t + v.dur);
    o.connect(bp).connect(out);
    o.start(t);
    o.stop(t + v.dur + 0.02);
  }
}

/** 클릭하면 틱 소리가 나는 것들 */
const CLICKABLE = 'button, a[href], [role="button"], [role="radio"], [role="tab"], [role="option"], label, summary';
/** 조준선이 올라가면 블립 (사진 더미 안에서는 스캔 스윕) */
const LOCKABLE = '[data-lock]';

/**
 * 화면 전체에 효과음을 단다: 클릭 → tick, 사진·재킷 위로 들어갈 때 → blip (더미 사진은 sweep).
 * 돌려준 함수로 뗀다.
 */
export function installUiSounds(): () => void {
  let hovered: Element | null = null;
  const down = (e: PointerEvent | KeyboardEvent) => {
    unlockAudio();
    if (e instanceof KeyboardEvent && e.key !== 'Enter' && e.key !== ' ') return;
    const el = e.target instanceof Element ? e.target.closest(CLICKABLE) : null;
    if (el && !(el as HTMLButtonElement).disabled) play('tick');
  };
  const over = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return;
    const el = e.target instanceof Element ? e.target.closest(LOCKABLE) : null;
    if (el === hovered) return;
    hovered = el;
    if (el) play(el.closest('.pile-item') ? 'sweep' : 'blip');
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
