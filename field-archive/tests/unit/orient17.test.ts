/** 17단계: 출력 A4 세로 · 가로 — 같은 디자인, 도판 두 칸이 쪽을 꽉 채운다 */
import { describe, expect, it } from 'vitest';
import { PAGE_H, PAGE_W, pageGeometry, SLOT } from '../../src/server/export/pdf';

const area = (b: { w: number; h: number }) => b.w * b.h;

describe('pageGeometry', () => {
  it('세로(기본): A4 595×842, 가로형 칸 2개가 위아래', () => {
    const g = pageGeometry();
    expect([g.W, g.H]).toEqual([PAGE_W, PAGE_H]);
    const [a, b] = g.plates;
    expect(a.x).toBe(b.x);
    expect(b.y).toBeGreaterThan(a.y + a.h); // 사이 간격
    expect(a.w).toBeGreaterThan(a.h);
    expect(SLOT).toMatchObject({ w: a.w, h: a.h }); // 예전 SLOT 그대로
    expect(g.filmCols).toBe(5);
  });

  it('가로: A4 842×595, 세로형 칸 2개가 좌우, 둘 다 쪽 안에서 꽉 찬다', () => {
    const g = pageGeometry('landscape');
    expect([g.W, g.H]).toEqual([PAGE_H, PAGE_W]);
    const [a, b] = g.plates;
    expect(a.y).toBe(b.y);
    expect(a.h).toBe(b.h);
    expect(a.w).toBeCloseTo(b.w);
    expect(b.x).toBeGreaterThan(a.x + a.w);
    expect(a.h).toBeGreaterThan(a.w);
    expect(b.x + b.w).toBeCloseTo(g.W - 22); // 오른쪽 여백까지
    expect(a.y + a.h).toBeCloseTo(g.BOTTOM); // 꼬리줄 바로 위까지
    expect(g.filmCols).toBe(7);
  });

  it('두 방향 모두 도판 한 칸 넓이가 거의 같다 (A4 의 절반)', () => {
    const p = area(pageGeometry('portrait').plates[0]);
    const l = area(pageGeometry('landscape').plates[0]);
    expect(Math.abs(p - l) / p).toBeLessThan(0.05);
  });
});
