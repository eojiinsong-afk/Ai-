import { describe, expect, it } from 'vitest';
import { PILE_MAX_ROT, pileCols, pileLayout, unitHash } from '../../src/web/lib/pile';

describe('사진 더미 배치', () => {
  const keys = Array.from({ length: 23 }, (_, i) => `IMG_${2000 + i}.JPG`);

  it('같은 사진은 늘 같은 자리·각도', () => {
    expect(pileLayout(keys, 900)).toEqual(pileLayout(keys, 900));
    expect(unitHash('a')).toBe(unitHash('a'));
    expect(unitHash('a', 1)).not.toBe(unitHash('a', 2));
    for (const k of keys) expect(unitHash(k)).toBeGreaterThanOrEqual(0), expect(unitHash(k)).toBeLessThan(1);
  });

  it('조금씩 기울고(±9도), 각도가 제각각', () => {
    const { items } = pileLayout(keys, 900);
    for (const it of items) expect(Math.abs(it.rot)).toBeLessThanOrEqual(PILE_MAX_ROT);
    expect(new Set(items.map((i) => i.rot)).size).toBeGreaterThan(15);
    expect(items.some((i) => i.rot < -2) && items.some((i) => i.rot > 2)).toBe(true);
  });

  it('옆·아래 사진과 겹치고, 판 밖으로 크게 나가지 않으며, 높이는 사진을 모두 담는다', () => {
    const W = 900;
    const { items, height } = pileLayout(keys, W);
    const overlaps = items.filter((a, i) => items.some((b, j) => i !== j && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h));
    expect(overlaps.length).toBeGreaterThan(items.length * 0.8);
    for (const it of items) {
      expect(it.x).toBeGreaterThan(0);
      expect(it.x + it.w).toBeLessThan(W);
      expect(it.y + it.h).toBeLessThanOrEqual(height);
    }
  });

  it('좁은 화면은 칸이 적다, 빈 목록도 괜찮다', () => {
    expect([pileCols(1200), pileCols(800), pileCols(500), pileCols(360)]).toEqual([5, 4, 3, 2]);
    expect(pileLayout([], 800).items).toEqual([]);
  });
});
