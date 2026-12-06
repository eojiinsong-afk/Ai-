import { describe, expect, it } from 'vitest';
import { TABLE_MAX_ROT, tableLayout } from '../../src/web/lib/table-layout';

const proj = (id: string, n: number) => ({ id, keys: Array.from({ length: n }, (_, i) => `${id}-photo-${i}`) });

describe('01 TABLE 사진 더미 배치', () => {
  const projects = [proj('a', 6), proj('b', 20), proj('c', 3), proj('d', 9), proj('e', 1), proj('f', 12)];

  it('같은 입력이면 같은 배치, 더미 하나에 최대 14장', () => {
    expect(tableLayout(projects, 1100)).toEqual(tableLayout(projects, 1100));
    const { piles, items } = tableLayout(projects, 1100);
    expect(piles.find((p) => p.id === 'b')).toMatchObject({ shown: 14, total: 20 });
    expect(items.filter((i) => i.projectId === 'b')).toHaveLength(14);
    expect(items).toHaveLength(6 + 14 + 3 + 9 + 1 + 12);
  });

  it('사진은 테이블 안에, 비뚤게, 높이는 모두 담는다', () => {
    const W = 1100;
    const { items, height } = tableLayout(projects, W);
    for (const it of items) {
      expect(it.x).toBeGreaterThanOrEqual(6);
      expect(it.x + it.w).toBeLessThanOrEqual(W - 6 + 1);
      expect(it.y + it.h).toBeLessThanOrEqual(height);
      expect(Math.abs(it.rot)).toBeLessThanOrEqual(TABLE_MAX_ROT);
    }
    expect(new Set(items.map((i) => i.rot)).size).toBeGreaterThan(30);
  });

  it('더미 사진은 자기 더미 가운데 가까이 모이고, 이웃 더미와는 층이 섞인다', () => {
    const { piles, items } = tableLayout(projects, 1100);
    for (const p of piles) {
      for (const it of items.filter((i) => i.projectId === p.id)) {
        const dx = it.x + it.w / 2 - p.cx;
        const dy = it.y + it.h / 2 - p.cy;
        expect(Math.hypot(dx, dy)).toBeLessThan(p.r * 1.3 + it.w);
      }
    }
    const zA = items.filter((i) => i.projectId === 'a').map((i) => i.z);
    const zB = items.filter((i) => i.projectId === 'b').map((i) => i.z);
    expect(Math.max(...zA)).toBeGreaterThan(Math.min(...zB));
    expect(Math.max(...zB)).toBeGreaterThan(Math.min(...zA));
  });

  it('좁은 화면은 한 줄에 더미가 적고, 빈 테이블도 괜찮다', () => {
    const wide = tableLayout(projects, 1300).piles;
    const narrow = tableLayout(projects, 360).piles;
    const perRow = (ps: typeof wide) => ps.filter((p) => p.cy < ps[0]!.cy + 40).length;
    expect(perRow(narrow)).toBeLessThan(perRow(wide));
    expect(tableLayout([], 800)).toMatchObject({ piles: [], items: [] });
  });
});
