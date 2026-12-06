/**
 * 배경음 — 소리 파일 없이 브라우저 신디사이저로 그때그때 만드는 미니멀 테크노 / 딥 앰비언트 고리(122 BPM).
 *  킥(네 박) · 엇박 하이햇 · 작은 16분 틱 · 서브 베이스 · 딥 단조 화음 찌르기(+ 딜레이 꼬리) · 낮게 깔린 바람 소리(드론)
 * '조금 앞서 예약하기'(lookahead) 방식이라 화면이 바빠도 박자가 밀리지 않는다.
 */
import { type Engine, kick, noiseHit, ready } from './audio-engine';
import { bassRoot, clapAt, secondsPerStep, STEPS, voicesAt } from './sound-core';

const AHEAD = 0.14; // 이만큼 앞까지 미리 예약 (초)
const TICK_MS = 25;

let timer: number | null = null;
let nextTime = 0;
let step = 0;
let bar = 0;
let fx: { delayIn: GainNode; filter: BiquadFilterNode; drone: Array<AudioScheduledSourceNode> } | null = null;

function buildFx(e: Engine) {
  const { ctx } = e;
  // 딜레이(3/16) + 되먹임 → 화음 꼬리가 길게 메아리친다
  const delay = ctx.createDelay(2);
  delay.delayTime.value = secondsPerStep() * 3;
  const fb = ctx.createGain();
  fb.gain.value = 0.48;
  const damp = ctx.createBiquadFilter();
  damp.type = 'lowpass';
  damp.frequency.value = 1800;
  const delayIn = ctx.createGain();
  delayIn.connect(delay);
  delay.connect(damp).connect(fb).connect(delay);
  const wet = ctx.createGain();
  wet.gain.value = 0.55;
  damp.connect(wet).connect(e.bgm);
  // 화음이 지나가는 필터 — 느린 LFO 로 열렸다 닫혔다
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.Q.value = 6;
  filter.frequency.value = 900;
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 0.06;
  const lfoAmt = ctx.createGain();
  lfoAmt.gain.value = 650;
  lfo.connect(lfoAmt).connect(filter.frequency);
  lfo.start();
  filter.connect(e.bgm);
  filter.connect(delayIn);
  // 낮은 드론: 잡음을 좁게 걸러 바람처럼 + 아주 낮은 사인 두 개
  const drone: AudioScheduledSourceNode[] = [lfo];
  const n = ctx.createBufferSource();
  n.buffer = e.noise;
  n.loop = true;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 420;
  bp.Q.value = 3;
  const ng = ctx.createGain();
  ng.gain.value = 0.035;
  n.connect(bp).connect(ng).connect(e.bgm);
  n.start();
  drone.push(n);
  for (const f of [55, 82.4]) {
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = f;
    const g = ctx.createGain();
    g.gain.value = 0.045;
    o.connect(g).connect(e.bgm);
    o.start();
    drone.push(o);
  }
  return { delayIn, filter, drone };
}

function schedule(e: Engine, t: number) {
  const { ctx } = e;
  const sp = secondsPerStep();
  for (const v of voicesAt(step, bar)) {
    if (v === 'kick') kick(e, e.bgm, t, { from: 140, to: 44, gain: 0.62, dur: 0.38 });
    else if (v === 'hat') noiseHit(e, e.bgm, t, { type: 'highpass', freq: 7200, gain: 0.16, dur: 0.05 });
    else if (v === 'tick') noiseHit(e, e.bgm, t, { type: 'bandpass', freq: 9500, q: 4, gain: 0.05, dur: 0.018 });
    else if (v === 'bass') {
      const o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.value = bassRoot(bar);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.32, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + sp * 1.6);
      o.connect(g).connect(e.bgm);
      o.start(t);
      o.stop(t + sp * 1.7);
    } else if (v === 'chord' && fx) {
      // 딥 테크노 단조 7화음 (근음은 베이스를 따라간다)
      const root = bassRoot(bar) * 4;
      for (const r of [1, 1.189, 1.498, 1.782]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = root * r;
        o.detune.value = (Math.random() - 0.5) * 12;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.05, t + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, t + sp * 2.2);
        o.connect(g).connect(fx.filter);
        o.start(t);
        o.stop(t + sp * 2.4);
      }
    }
  }
  if (clapAt(step, bar)) noiseHit(e, e.bgm, t, { type: 'bandpass', freq: 1600, q: 1.2, gain: 0.22, dur: 0.12 });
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
export function startBgm(volume = 0.5): boolean {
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
  // 드론은 끊지 않고 소리만 0 (다시 켤 때 이어서)
}
