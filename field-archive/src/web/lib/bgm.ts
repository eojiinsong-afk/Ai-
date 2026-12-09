/**
 * 배경음 — 소리 파일 없이 브라우저 신디사이저로 그때그때 만드는 시티팝 / 펑크 고리 (108 BPM, 새로 만든 곡).
 *  킥 · 백비트 스네어 · 16분 하이햇(정박 세게) · 옥타브를 뛰는 펑크 베이스 · 기타 커팅 · 전자 피아노(FM) 컴핑 · 따뜻한 스트링 패드
 *  화음 진행 IVmaj7 → iii7 → ii9 → V13 (한 마디씩)
 * '조금 앞서 예약하기'(lookahead) 방식이라 화면이 바빠도 박자가 밀리지 않는다.
 */
import { type Engine, kick, noiseHit, ready } from './audio-engine';
import { bassNoteAt, chordAt, hatAccent, secondsPerStep, STEPS, voicesAt } from './sound-core';

const AHEAD = 0.14; // 이만큼 앞까지 미리 예약 (초)
const TICK_MS = 25;

let timer: number | null = null;
let nextTime = 0;
let step = 0;
let bar = 0;
let fx: { keys: GainNode; pad: BiquadFilterNode } | null = null;

const semi = (hz: number, s: number) => hz * 2 ** (s / 12);

function buildFx(e: Engine) {
  const { ctx } = e;
  // 피아노·기타 뒤에 점8분 딜레이 (부드러운 공간감)
  const delay = ctx.createDelay(2);
  delay.delayTime.value = secondsPerStep() * 3;
  const fb = ctx.createGain();
  fb.gain.value = 0.3;
  const damp = ctx.createBiquadFilter();
  damp.type = 'lowpass';
  damp.frequency.value = 2400;
  delay.connect(damp).connect(fb).connect(delay);
  const wet = ctx.createGain();
  wet.gain.value = 0.32;
  damp.connect(wet).connect(e.bgm);
  const keys = ctx.createGain();
  keys.gain.value = 1;
  keys.connect(e.bgm);
  keys.connect(delay);
  // 패드는 따뜻하게 (높은 쪽을 깎는다)
  const pad = ctx.createBiquadFilter();
  pad.type = 'lowpass';
  pad.frequency.value = 1100;
  pad.Q.value = 0.7;
  pad.connect(e.bgm);
  return { keys, pad };
}

/** 전자 피아노: 사인파를 사인파로 살짝 흔드는 FM — 치는 순간 반짝이고 금방 둥글어진다 */
function ep(e: Engine, dest: AudioNode, t: number, hz: number, dur: number, gain: number) {
  const { ctx } = e;
  const car = ctx.createOscillator();
  car.frequency.value = hz;
  const mod = ctx.createOscillator();
  mod.frequency.value = hz;
  const idx = ctx.createGain();
  idx.gain.setValueAtTime(hz * 1.6, t);
  idx.gain.exponentialRampToValueAtTime(hz * 0.08, t + 0.25);
  mod.connect(idx).connect(car.frequency);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  car.connect(g).connect(dest);
  car.start(t);
  mod.start(t);
  car.stop(t + dur + 0.02);
  mod.stop(t + dur + 0.02);
}

/** 한 칸 예약 (미리 듣기 파일 만들 때도 쓴다) */
export function scheduleStep(e: Engine, t: number, atStep: number, atBar: number) {
  fx ??= buildFx(e);
  step = atStep;
  bar = atBar;
  schedule(e, t);
}

function schedule(e: Engine, t: number) {
  const { ctx } = e;
  const sp = secondsPerStep();
  const chord = chordAt(bar);

  // 마디 첫 칸: 스트링 패드가 한 마디 내내 깔린다
  if (step === 0 && fx) {
    const len = sp * STEPS;
    for (const tone of chord.tones) {
      for (const det of [-6, 6]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = semi(chord.root * 4, tone > 12 ? tone - 12 : tone);
        o.detune.value = det;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.012, t + 0.35);
        g.gain.setValueAtTime(0.012, t + len - 0.25);
        g.gain.exponentialRampToValueAtTime(0.0001, t + len + 0.1);
        o.connect(g).connect(fx.pad);
        o.start(t);
        o.stop(t + len + 0.15);
      }
    }
  }

  for (const v of voicesAt(step, bar)) {
    if (v === 'kick') kick(e, e.bgm, t, { from: 115, to: 48, gain: 0.5, dur: 0.3 });
    else if (v === 'snare') {
      noiseHit(e, e.bgm, t, { type: 'bandpass', freq: 1900, q: 0.8, gain: 0.26, dur: 0.15 });
      const o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.setValueAtTime(200, t);
      o.frequency.exponentialRampToValueAtTime(150, t + 0.06);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.16, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
      o.connect(g).connect(e.bgm);
      o.start(t);
      o.stop(t + 0.1);
    } else if (v === 'hat') noiseHit(e, e.bgm, t, { type: 'highpass', freq: 8200, gain: 0.075 * hatAccent(step), dur: 0.028 });
    else if (v === 'openHat') noiseHit(e, e.bgm, t, { type: 'highpass', freq: 7600, gain: 0.07, dur: 0.2 });
    else if (v === 'guitar' && fx) {
      // 뮤트 커팅: 높은 화음을 아주 짧게 + 줄 긁는 잡음
      for (const tone of chord.tones.slice(1, 4)) {
        const o = ctx.createOscillator();
        o.type = 'square';
        o.frequency.value = semi(chord.root * 8, tone % 12);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 1700;
        bp.Q.value = 1.6;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.03, t + 0.003);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
        o.connect(bp).connect(g).connect(fx.keys);
        o.start(t);
        o.stop(t + 0.07);
      }
      noiseHit(e, e.bgm, t, { type: 'bandpass', freq: 2400, q: 2.5, gain: 0.03, dur: 0.02 });
    } else if (v === 'keys' && fx) {
      for (const tone of chord.tones) ep(e, fx.keys, t, semi(chord.root * 4, tone), sp * 3.2, 0.045);
    }
  }

  // 펑크 베이스: 톱니파를 필터로 '뚝' 닫아 튕기는 소리 + 밑에 사인
  const hz = bassNoteAt(step, bar);
  if (hz && !(bar % 8 === 7 && step >= 12)) {
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = hz;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 5;
    lp.frequency.setValueAtTime(1600, t);
    lp.frequency.exponentialRampToValueAtTime(260, t + 0.09);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.22, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + sp * 1.5);
    o.connect(lp).connect(g).connect(e.bgm);
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.value = hz;
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.0001, t);
    sg.gain.exponentialRampToValueAtTime(0.2, t + 0.006);
    sg.gain.exponentialRampToValueAtTime(0.0001, t + sp * 1.6);
    sub.connect(sg).connect(e.bgm);
    for (const n of [o, sub]) {
      n.start(t);
      n.stop(t + sp * 1.7);
    }
  }
}

function loop() {
  const e = ready();
  if (!e) return;
  while (nextTime < e.ctx.currentTime + AHEAD) {
    schedule(e, nextTime);
    nextTime += secondsPerStep();
    step = (step + 1) % STEPS;
    if (step === 0) bar++;
  }
}

export const bgmPlaying = () => timer !== null;

/** 틀기 (이미 틀고 있으면 그대로). 소리 장치가 아직 잠겨 있으면 false */
export function startBgm(volume = 0.55): boolean {
  const e = ready();
  if (!e) return false;
  if (timer !== null) return true;
  fx ??= buildFx(e);
  const t = e.ctx.currentTime;
  e.bgm.gain.cancelScheduledValues(t);
  e.bgm.gain.setValueAtTime(e.bgm.gain.value, t);
  e.bgm.gain.linearRampToValueAtTime(volume, t + 1.5);
  nextTime = t + 0.06;
  step = 0;
  bar = 0;
  timer = window.setInterval(loop, TICK_MS);
  loop();
  return true;
}

/** 끄기: 1초 동안 줄였다가 멈춘다 */
export function stopBgm() {
  const e = ready();
  if (timer !== null) window.clearInterval(timer);
  timer = null;
  if (!e) return;
  const t = e.ctx.currentTime;
  e.bgm.gain.cancelScheduledValues(t);
  e.bgm.gain.setValueAtTime(e.bgm.gain.value, t);
  e.bgm.gain.linearRampToValueAtTime(0, t + 0.8);
}
