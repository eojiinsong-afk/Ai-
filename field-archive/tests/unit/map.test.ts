/** 7단계: 지도 계산 — 핀 묶기, 거리, 동네 이름 */
import { describe, expect, it } from 'vitest';
import { boundsOf, clusterPoints, distanceM, needsGeocode, regionOf, sameSpot, shortRegion } from '../../src/web/lib/map-cluster';

describe('가까운 핀 묶기', () => {
  it('반경 안에 겹치는 핀은 하나로, 떨어진 핀은 따로', () => {
    const c = clusterPoints(
      [
        { id: 'a', x: 100, y: 100 },
        { id: 'b', x: 120, y: 110 },
        { id: 'c', x: 400, y: 300 },
        { id: 'd', x: 110, y: 90 },
      ],
      38,
    );
    expect(c.map((g) => g.ids)).toEqual([['a', 'b', 'd'], ['c']]);
    expect(c[0]!.x).toBeCloseTo(110);
    expect(c[0]!.y).toBeCloseTo(100);
  });

  it('줌인하면(점 사이가 벌어지면) 갈라지고, 같은 입력이면 같은 결과', () => {
    const pts = (k: number) => [
      { id: 'a', x: 0, y: 0 },
      { id: 'b', x: 30 * k, y: 0 },
      { id: 'c', x: 60 * k, y: 0 },
    ];
    expect(clusterPoints(pts(1), 38).map((g) => g.ids)).toEqual([['a', 'b'], ['c']]);
    expect(clusterPoints(pts(3), 38)).toHaveLength(3);
    expect(clusterPoints(pts(1), 38)).toEqual(clusterPoints(pts(1), 38));
  });

  it('화면 밖 계산 오류(NaN)는 건너뛴다', () => {
    expect(clusterPoints([{ id: 'a', x: Number.NaN, y: 1 }, { id: 'b', x: 1, y: 1 }], 10).map((g) => g.ids)).toEqual([['b']]);
  });
});

describe('거리·상자', () => {
  const gong = { lat: 37.5762, lng: 126.9879 };
  const leeum = { lat: 37.5384, lng: 126.999 };
  it('공간 사옥 ↔ 리움 ≈ 4.3km', () => {
    expect(distanceM(gong, leeum) / 1000).toBeCloseTo(4.31, 1);
    expect(distanceM(gong, gong)).toBe(0);
  });
  it('상자와 같은 자리 판단', () => {
    expect(boundsOf([gong, leeum])).toEqual({ sw: { lat: 37.5384, lng: 126.9879 }, ne: { lat: 37.5762, lng: 126.999 } });
    expect(boundsOf([])).toBeNull();
    expect(sameSpot([gong, { lat: 37.5763, lng: 126.988 }])).toBe(true);
    expect(sameSpot([gong, leeum])).toBe(false);
  });
});

describe('동네 이름', () => {
  it('시·도는 짧게', () => {
    expect(shortRegion('서울특별시', '종로구', '원서동')).toBe('서울 종로구 원서동');
    expect(shortRegion('경기도', '성남시 분당구', '')).toBe('경기 성남시 분당구');
    expect(shortRegion('충청북도', '청주시', '오창읍')).toBe('충북 청주시 오창읍');
    expect(shortRegion('Tokyo', 'Minato', '')).toBe('Tokyo Minato');
  });
  it('저장된 이름 읽기, 다시 찾을지 판단 (없거나 250m 넘게 움직였을 때)', () => {
    const c = { lat: 37.5762, lng: 126.9879 };
    const saved = { region: '서울 종로구 원서동', lat: 37.5762, lng: 126.9879 };
    expect(regionOf(saved)).toBe('서울 종로구 원서동');
    expect(regionOf({ region: '  ' })).toBeNull();
    expect(regionOf(null)).toBeNull();
    expect(needsGeocode(null, c)).toBe(true);
    expect(needsGeocode(saved, c)).toBe(false);
    expect(needsGeocode(saved, { lat: 37.5762, lng: 126.9879 + 0.002 })).toBe(false); // ≈ 176m
    expect(needsGeocode(saved, { lat: 37.5384, lng: 126.999 })).toBe(true);
    expect(needsGeocode({ region: '서울', lat: 'x' }, c)).toBe(true);
  });
});

describe('묶음끼리 겹치지 않기', () => {
  it('가운데가 옮겨 가 서로 가까워진 묶음은 합친다', () => {
    const c = clusterPoints(
      [
        { id: 'a', x: 0, y: 0 },
        { id: 'b', x: 36, y: 0 },
        { id: 'c', x: 70, y: 0 },
        { id: 'd', x: 104, y: 0 },
      ],
      38,
    );
    for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) expect(Math.hypot(c[i]!.x - c[j]!.x, c[i]!.y - c[j]!.y)).toBeGreaterThan(38);
    expect(c.flatMap((g) => g.ids).sort()).toEqual(['a', 'b', 'c', 'd']);
  });
});
