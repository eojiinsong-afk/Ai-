import { describe, expect, it } from 'vitest';
import { bassRoot, clapAt, MIN_GAP_MS, parseBgmPref, parseSoundPref, PATTERN, secondsPerStep, shouldPlay, STEPS, VOICES, voicesAt } from '../../src/web/lib/sound-core';

describe('UI 효과음', () => {
  it('효과음은 처음엔 켬, 배경음은 처음엔 끔', () => {
    expect(parseSoundPref(null)).toBe(true);
    expect(parseSoundPref('off')).toBe(false);
    expect(parseBgmPref(null)).toBe(false);
    expect(parseBgmPref('on')).toBe(true);
    expect(parseBgmPref('off')).toBe(false);
  });

  it('같은 소리가 너무 촘촘하게 겹치지 않는다', () => {
    expect(shouldPlay(undefined, 0, 'blip')).toBe(true);
    expect(shouldPlay(1000, 1000 + MIN_GAP_MS.blip - 1, 'blip')).toBe(false);
    expect(shouldPlay(1000, 1000 + MIN_GAP_MS.blip, 'blip')).toBe(true);
    expect(MIN_GAP_MS.complete).toBeGreaterThan(MIN_GAP_MS.sweep);
  });

  it('짧고 단단하지만 터지지 않는 크기 (앞 단계보다 크게, 1 미만)', () => {
    expect(VOICES.tick.dur).toBeLessThanOrEqual(0.04);
    expect(VOICES.tick.gain).toBeGreaterThan(0.2);
    expect(VOICES.blip.to).toBeLessThan(VOICES.blip.from);
    expect(VOICES.sweep.to).toBeGreaterThan(VOICES.sweep.from);
    for (const v of Object.values(VOICES)) {
      expect(v.gain).toBeGreaterThan(0.1);
      expect(v.gain).toBeLessThan(0.6);
    }
  });
});

describe('배경음 무늬', () => {
  it('122 BPM 16분음표 한 칸 ≈ 0.123초, 무늬는 16칸', () => {
    expect(secondsPerStep(122)).toBeCloseTo(0.123, 3);
    for (const p of Object.values(PATTERN)) expect(p).toHaveLength(STEPS);
  });
  it('킥은 네 박마다, 하이햇은 엇박', () => {
    expect([0, 4, 8, 12].every((s) => voicesAt(s, 1).includes('kick'))).toBe(true);
    expect(voicesAt(2, 1)).toContain('hat');
    expect(voicesAt(2, 1)).not.toContain('kick');
  });
  it('마디에 따라 변한다: 첫 마디엔 화음 쉼, 4마디째 클랩, 베이스 음이 4마디마다 바뀜', () => {
    expect(voicesAt(6, 0)).not.toContain('chord');
    expect(voicesAt(6, 1)).toContain('chord');
    expect(clapAt(4, 3)).toBe(true);
    expect(clapAt(4, 2)).toBe(false);
    expect(bassRoot(0)).toBe(55);
    expect(bassRoot(8)).not.toBe(bassRoot(0));
  });
});
