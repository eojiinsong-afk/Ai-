import { describe, expect, it } from 'vitest';
import { bassNoteAt, BGM_BPM, chordAt, CHORDS, hatAccent, MIN_GAP_MS, parseBgmPref, parseSoundPref, PATTERN, secondsPerStep, shouldPlay, STEPS, VOICES, voicesAt } from '../../src/web/lib/sound-core';

describe('타자기 효과음', () => {
  it('효과음은 처음엔 켬, 배경음은 처음엔 끔', () => {
    expect(parseSoundPref(null)).toBe(true);
    expect(parseSoundPref('off')).toBe(false);
    expect(parseBgmPref(null)).toBe(false);
    expect(parseBgmPref('on')).toBe(true);
    expect(parseBgmPref('off')).toBe(false);
  });

  it('같은 소리가 너무 촘촘하게 겹치지 않는다 (글자 입력은 빠르게 쳐도 따라온다)', () => {
    expect(shouldPlay(undefined, 0, 'blip')).toBe(true);
    expect(shouldPlay(1000, 1000 + MIN_GAP_MS.blip - 1, 'blip')).toBe(false);
    expect(shouldPlay(1000, 1000 + MIN_GAP_MS.blip, 'blip')).toBe(true);
    expect(MIN_GAP_MS.key).toBeLessThanOrEqual(30);
    expect(MIN_GAP_MS.complete).toBeGreaterThan(MIN_GAP_MS.sweep);
  });

  it('글쇠는 짧은 타격, 스페이스바는 더 낮고, 사진 위는 아주 작게, 종은 높게', () => {
    expect(VOICES.tick.dur).toBeLessThanOrEqual(0.04);
    expect(VOICES.confirm.body).toBeLessThan(VOICES.tick.body);
    expect(VOICES.blip.gain).toBeLessThan(VOICES.key.gain);
    expect(VOICES.key.gain).toBeLessThan(VOICES.tick.gain);
    expect(VOICES.complete.bell).toBeGreaterThan(1500);
    for (const v of Object.values(VOICES)) {
      expect(v.gain).toBeGreaterThan(0.05);
      expect(v.gain).toBeLessThan(0.6);
    }
  });
});

describe('배경음 (시티팝 / 펑크)', () => {
  it('108 BPM 16분음표 한 칸 ≈ 0.139초, 무늬는 16칸', () => {
    expect(BGM_BPM).toBe(108);
    expect(secondsPerStep()).toBeCloseTo(0.139, 3);
    for (const p of Object.values(PATTERN)) expect(p).toHaveLength(STEPS);
  });
  it('백비트 스네어(2·4박), 하이햇은 정박 세게', () => {
    expect(voicesAt(4, 2)).toContain('snare');
    expect(voicesAt(12, 2)).toContain('snare');
    expect(voicesAt(0, 2)).toContain('kick');
    expect(hatAccent(0)).toBeGreaterThan(hatAccent(1));
  });
  it('첫 두 마디는 피아노 없이 시작, 8마디째 끝은 숨 고르기', () => {
    expect(voicesAt(3, 0)).not.toContain('keys');
    expect(voicesAt(3, 2)).toContain('keys');
    expect(voicesAt(13, 7)).not.toContain('guitar');
    expect(voicesAt(12, 7)).toContain('snare');
  });
  it('화음은 한 마디씩 4개를 돌고, 베이스는 그 근음을 따라 옥타브를 뛴다', () => {
    expect(CHORDS.map((c) => c.name)).toEqual(['Fmaj7', 'Em7', 'Dm9', 'G13']);
    expect(chordAt(4)).toBe(chordAt(0));
    expect(bassNoteAt(0, 0)).toBeCloseTo(87.31, 1);
    expect(bassNoteAt(2, 0)).toBeCloseTo(87.31 * 2, 1);
    expect(bassNoteAt(1, 0)).toBeNull();
    expect(bassNoteAt(0, 1)).not.toBe(bassNoteAt(0, 0));
  });
});
