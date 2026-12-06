/**
 * 인더스트리얼 / 미니멀 테크노 결의 UI 효과음 + 배경음 스위치.
 * 소리 파일 없이 브라우저 안의 신디사이저(Web Audio API)로 그때그때 만든다.
 *  · tick     : 클릭 — 마른 사각파 틱 + 높은 잡음 '칙'
 *  · blip     : 사진 위에 조준선이 올라갈 때 — 짧은 킥처럼 '둥'
 *  · sweep    : 레이저 스캔 — 필터가 위로 훑는 톱니파 + 잡음
 *  · lock     : 스캔 시작 — 삑-삑
 *  · confirm  : 사진 한 장 분석 끝 — 금속성 '칭'
 *  · complete : 전체 분석 완료 — 킥 + 단조 화음 찌르기 + 메아리
 * 효과음(SFX)·배경음(BGM)은 위쪽 바에서 따로 끄고 켜며(MUTE 는 둘 다), 고른 값은 이 기기에 기억한다.
 */
import { create } from 'zustand';
import { kick, noiseHit, ready, unlockAudio, whenUnlocked } from './audio-engine';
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
  const c = e.ctx;
  const t = c.currentTime + 0.003;
  const out = c.createGain();
  out.connect(e.sfx);

  if (name === 'tick') {
    const v = VOICES.tick;
    const o = c.createOscillator();
    o.type = 'square';
    o.frequency.setValueAtTime(v.freq, t);
    o.frequency.exponentialRampToValueAtTime(v.freq * 0.4, t + v.dur);
    const sh = c.createWaveShaper();
    sh.curve = e.drive;
    out.gain.setValueAtTime(v.gain, t);
    out.gain.exponentialRampToValueAtTime(0.0001, t + v.dur);
    o.connect(sh).connect(out);
    o.start(t);
    o.stop(t + v.dur + 0.01);
    noiseHit(e, e.sfx, t, { type: 'highpass', freq: 5200, gain: v.noise, dur: v.dur * 0.7 });
  } else if (name === 'blip') {
    const v = VOICES.blip;
    kick(e, out, t, { from: v.from, to: v.to, gain: v.gain, dur: v.dur });
    out.gain.value = 1;
    noiseHit(e, e.sfx, t, { type: 'bandpass', freq: 3200, q: 2, gain: 0.08, dur: 0.012 });
  } else if (name === 'sweep') {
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
    out.gain.exponentialRampToValueAtTime(v.gain, t + 0.03);
    out.gain.exponentialRampToValueAtTime(0.0001, t + v.dur);
    o.connect(bp).connect(out);
    o.start(t);
    o.stop(t + v.dur + 0.02);
    noiseHit(e, e.sfx, t + v.dur * 0.6, { type: 'highpass', freq: 6000, gain: 0.05, dur: v.dur * 0.4 });
  } else if (name === 'lock') {
    const v = VOICES.lock;
    v.freqs.forEach((f, i) => {
      const s = t + i * v.gap;
      const o = c.createOscillator();
      o.type = 'square';
      o.frequency.value = f;
      const g = c.createGain();
      g.gain.setValueAtTime(v.gain, s);
      g.gain.setValueAtTime(v.gain, s + v.dur * 0.8);
      g.gain.exponentialRampToValueAtTime(0.0001, s + v.dur);
      o.connect(g).connect(e.sfx);
      o.start(s);
      o.stop(s + v.dur + 0.01);
    });
  } else if (name === 'confirm') {
    const v = VOICES.confirm;
    for (const f of v.freqs) {
      const o = c.createOscillator();
      o.type = 'square';
      o.frequency.value = f;
      const g = c.createGain();
      g.gain.setValueAtTime(v.gain / v.freqs.length, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + v.dur);
      o.connect(g).connect(e.sfx);
      o.start(t);
      o.stop(t + v.dur + 0.01);
    }
    noiseHit(e, e.sfx, t, { type: 'bandpass', freq: 4800, q: 8, gain: 0.14, dur: 0.08 });
  } else {
    const v = VOICES.complete;
    kick(e, e.sfx, t, { from: v.kick, to: 40, gain: 0.7, dur: 0.45 });
    kick(e, e.sfx, t + 0.18, { from: v.kick, to: 40, gain: 0.45, dur: 0.3 });
    // 단조 화음: 필터가 열렸다 닫히며 '찌르는' 소리 → 메아리
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 8;
    lp.frequency.setValueAtTime(300, t);
    lp.frequency.exponentialRampToValueAtTime(3400, t + 0.12);
    lp.frequency.exponentialRampToValueAtTime(500, t + v.dur);
    const delay = c.createDelay(1);
    delay.delayTime.value = 0.18;
    const fb = c.createGain();
    fb.gain.value = 0.42;
    delay.connect(fb).connect(delay);
    out.gain.setValueAtTime(0.0001, t);
    out.gain.exponentialRampToValueAtTime(v.gain, t + 0.01);
    out.gain.exponentialRampToValueAtTime(0.0001, t + v.dur);
    lp.connect(out);
    lp.connect(delay);
    const wet = c.createGain();
    wet.gain.value = 0.4;
    delay.connect(wet).connect(e.sfx);
    wet.gain.setValueAtTime(0.4, t + v.dur);
    wet.gain.linearRampToValueAtTime(0, t + v.dur + 1.2);
    for (const f of v.chord) {
      for (const det of [-7, 7]) {
        const o = c.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = f;
        o.detune.value = det;
        o.connect(lp);
        o.start(t);
        o.stop(t + v.dur + 0.05);
      }
    }
    // 올라가는 확인 블립 세 개
    [880, 1320, 1760].forEach((f, i) => {
      const s = t + 0.32 + i * 0.09;
      const o = c.createOscillator();
      o.type = 'square';
      o.frequency.value = f;
      const g = c.createGain();
      g.gain.setValueAtTime(0.09, s);
      g.gain.exponentialRampToValueAtTime(0.0001, s + 0.07);
      o.connect(g).connect(e.sfx);
      o.start(s);
      o.stop(s + 0.08);
    });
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
    if (e instanceof KeyboardEvent && e.key !== 'Enter' && e.key !== ' ') return;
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
