import { describe, expect, it } from 'vitest';
import { clampPos, useDock } from '../../src/web/lib/dock-store';

describe('16단계: 검색 + 출력 바구니 포스트잇 묶음', () => {
  it('둘은 따로 접고 편다', () => {
    const d = useDock.getState();
    d.setFolded('search', true);
    d.setFolded('tray', false);
    expect(useDock.getState().folded).toEqual({ search: true, tray: false });
    useDock.getState().setFolded('tray', true);
    useDock.getState().setFolded('search', false);
    expect(useDock.getState().folded).toEqual({ search: false, tray: true });
  });

  it('묶음은 화면 밖으로 나가지 않는다 (아래로는 머리 한 줄이 보일 만큼)', () => {
    expect(clampPos({ x: -50, y: -10 }, 268, 400, 1400, 900)).toEqual({ x: 0, y: 0 });
    expect(clampPos({ x: 5000, y: 5000 }, 268, 400, 1400, 900)).toEqual({ x: 1132, y: 820 });
    expect(clampPos({ x: 300, y: 200 }, 268, 400, 1400, 900)).toEqual({ x: 300, y: 200 });
  });
});
