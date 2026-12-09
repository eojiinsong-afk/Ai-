/**
 * 소리 장치 하나를 효과음(SFX)과 배경음(BGM)이 함께 쓴다.
 *   SFX 버스 ─┐
 *   BGM 버스 ─┴→ 압축기(크게 해도 찢어지지 않게) → 스피커
 * 브라우저 규칙상 첫 클릭(또는 키 입력) 뒤부터 소리가 난다.
 */
export interface Engine {
  ctx: AudioContext;
  sfx: GainNode;
  bgm: GainNode;
  noise: AudioBuffer;
  drive: WaveShaperNode['curve'];
}

let engine: Engine | null = null;
let unlocked = false;
const onUnlock: Array<() => void> = [];

function create(): Engine | null {
  if (engine) return engine;
  if (typeof window === 'undefined') return null;
  const AC = (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) as typeof AudioContext | undefined;
  if (!AC) return null;
  try {
    const ctx = new AC();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 8;
    comp.ratio.value = 6;
    comp.attack.value = 0.002;
    comp.release.value = 0.18;
    const out = ctx.createGain();
    out.gain.value = 1.1;
    comp.connect(out).connect(ctx.destination);
    const sfx = ctx.createGain();
    sfx.gain.value = 1;
    sfx.connect(comp);
    const bgm = ctx.createGain();
    bgm.gain.value = 0;
    bgm.connect(comp);
    // 하얀 잡음 1초 (하이햇·금속성 질감)
    const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // 살짝 찌그러뜨리는 곡선 (인더스트리얼한 거친 맛)
    const n = 1024;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      curve[i] = Math.tanh(x * 2.4);
    }
    engine = { ctx, sfx, bgm, noise, drive: curve };
  } catch {
    engine = null;
  }
  return engine;
}

/** 첫 사용자 동작에서 소리 장치를 깨운다 */
export function unlockAudio() {
  const e = create();
  if (!e) return;
  if (e.ctx.state === 'suspended') void e.ctx.resume().catch(() => {});
  if (unlocked) return;
  unlocked = true;
  for (const f of onUnlock.splice(0)) f();
}

/** 깨운 뒤에 할 일 (배경음은 첫 동작 전에는 시작할 수 없다) */
export function whenUnlocked(f: () => void) {
  if (unlocked) f();
  else onUnlock.push(f);
}

/** 소리를 낼 수 있으면 장치를 돌려준다 */
export function ready(): Engine | null {
  if (!unlocked || !engine || engine.ctx.state !== 'running') return null;
  return engine;
}

/** 잡음 조각 하나를 필터에 통과시켜 친다 */
export function noiseHit(e: Engine, dest: AudioNode, t: number, o: { type: BiquadFilterType; freq: number; q?: number; gain: number; dur: number }) {
  const src = e.ctx.createBufferSource();
  src.buffer = e.noise;
  const f = e.ctx.createBiquadFilter();
  f.type = o.type;
  f.frequency.value = o.freq;
  if (o.q) f.Q.value = o.q;
  const g = e.ctx.createGain();
  g.gain.setValueAtTime(o.gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
  src.connect(f).connect(g).connect(dest);
  const off = Math.random() * 0.8;
  src.start(t, off, o.dur + 0.02);
}

/** 킥 드럼: 사인파가 높은 데서 낮게 확 떨어진다 */
export function kick(e: Engine, dest: AudioNode, t: number, o: { from: number; to: number; gain: number; dur: number }) {
  const osc = e.ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(o.from, t);
  osc.frequency.exponentialRampToValueAtTime(o.to, t + o.dur * 0.5);
  const sh = e.ctx.createWaveShaper();
  sh.curve = e.drive;
  const g = e.ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(o.gain, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
  osc.connect(sh).connect(g).connect(dest);
  osc.start(t);
  osc.stop(t + o.dur + 0.02);
}

/**
 * 타자기 글쇠 한 번: 활자가 종이를 때리는 마른 '딸깍'(좁게 거른 잡음) + 몸통 '탁'(낮은 음이 빨리 꺼짐)
 * + 조금 뒤 글쇠가 돌아오는 작은 딸깍. 칠 때마다 높이를 조금씩 바꿔 기계 소리처럼.
 */
export function strike(e: Engine, dest: AudioNode, t: number, o: { body: number; click: number; dur: number; gain: number; release?: boolean }) {
  const jitter = 0.92 + Math.random() * 0.16;
  noiseHit(e, dest, t, { type: 'bandpass', freq: o.click * jitter, q: 1.4, gain: o.gain, dur: o.dur });
  noiseHit(e, dest, t, { type: 'highpass', freq: 6500, gain: o.gain * 0.5, dur: 0.006 });
  const osc = e.ctx.createOscillator();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(o.body * jitter, t);
  osc.frequency.exponentialRampToValueAtTime(o.body * 0.55, t + o.dur * 1.5);
  const g = e.ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(o.gain * 0.9, t + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur * 1.6);
  osc.connect(g).connect(dest);
  osc.start(t);
  osc.stop(t + o.dur * 1.7);
  if (o.release !== false) noiseHit(e, dest, t + 0.055 + Math.random() * 0.02, { type: 'bandpass', freq: o.click * 1.6, q: 2, gain: o.gain * 0.22, dur: 0.008 });
}
