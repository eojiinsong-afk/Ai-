import { describe, expect, it } from 'vitest';
import { MIN_GAP_MS, parseSoundPref, shouldPlay, VOICES } from '../../src/web/lib/sound-core';

describe('UI 효과음', () => {
  it('처음엔 켬, off 로 저장하면 끔', () => {
    expect(parseSoundPref(null)).toBe(true);
    expect(parseSoundPref('on')).toBe(true);
    expect(parseSoundPref('off')).toBe(false);
  });

  it('같은 소리가 너무 촘촘하게 겹치지 않는다', () => {
    expect(shouldPlay(undefined, 0, 'blip')).toBe(true);
    expect(shouldPlay(1000, 1000 + MIN_GAP_MS.blip - 1, 'blip')).toBe(false);
    expect(shouldPlay(1000, 1000 + MIN_GAP_MS.blip, 'blip')).toBe(true);
    expect(MIN_GAP_MS.sweep).toBeGreaterThan(MIN_GAP_MS.tick);
  });

  it('소리는 짧고 작다 (클릭 틱 30ms 안, 블립은 낮게 떨어지고, 스윕은 위로 훑는다)', () => {
    expect(VOICES.tick.dur).toBeLessThanOrEqual(0.03);
    expect(VOICES.blip.to).toBeLessThan(VOICES.blip.from);
    expect(VOICES.blip.from).toBeLessThan(400);
    expect(VOICES.sweep.to).toBeGreaterThan(VOICES.sweep.from);
    for (const v of Object.values(VOICES)) expect(v.gain).toBeLessThanOrEqual(0.1);
  });
});
