import { describe, expect, it } from 'vitest';
import { clampIndex, crateSlots, filterRecords, readPref, sectionAt, slotPose, yearOf, yearSections } from '../../src/web/lib/crate';

const rec = (id: string, visitYm: string | null, category: '건축' | '전시' | null = '건축') => ({ id, visitYm, category });

describe('3D 레코드 상자', () => {
  const books = [rec('a', '2026.05'), rec('b', '2026.03', '전시'), rec('c', '2025.11'), rec('d', '2024.02', '전시'), rec('e', null)];

  it('분야 필터: ALL / ARCH / EXH', () => {
    expect(filterRecords(books, 'all').map((b) => b.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(filterRecords(books, 'arch').map((b) => b.id)).toEqual(['a', 'c', 'e']);
    expect(filterRecords(books, 'exh').map((b) => b.id)).toEqual(['b', 'd']);
  });

  it('연도 칸막이: 해마다 한 칸, 날짜 없으면 UNDATED, 첫 레코드 자리를 안다', () => {
    expect(yearOf('2026.03')).toBe('2026');
    expect(yearOf(null)).toBe('UNDATED');
    expect(yearSections(books)).toEqual([
      { year: '2026', first: 0, count: 2 },
      { year: '2025', first: 2, count: 1 },
      { year: '2024', first: 3, count: 1 },
      { year: 'UNDATED', first: 4, count: 1 },
    ]);
  });

  it('상자 안 순서: 칸막이 → 그 해 레코드들', () => {
    const slots = crateSlots(books);
    expect(slots.map((s) => (s.kind === 'divider' ? `[${s.section.year}]` : s.book.id))).toEqual(['[2026]', 'a', 'b', '[2025]', 'c', '[2024]', 'd', '[UNDATED]', 'e']);
    expect(slots.map((s) => s.at)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    const c = slots.find((s) => s.kind === 'record' && s.book.id === 'c');
    expect(c && c.kind === 'record' && c.index).toBe(2);
  });

  it('넘기기는 처음과 끝에서 멈추고, 들린 레코드의 연도를 안다', () => {
    expect(clampIndex(-1, 5)).toBe(0);
    expect(clampIndex(9, 5)).toBe(4);
    expect(clampIndex(3, 0)).toBe(0);
    const sections = yearSections(books);
    expect(sectionAt(sections, 1)?.year).toBe('2026');
    expect(sectionAt(sections, 3)?.year).toBe('2024');
    expect(sectionAt(sections, 9)).toBeNull();
  });

  it('자세: 들린 장은 맨 앞, 뒤쪽은 멀수록 뒤로, 넘긴 장은 앞으로 쓰러진다', () => {
    const focus = slotPose(0);
    const behind1 = slotPose(1);
    const behind5 = slotPose(5);
    const front = slotPose(-1);
    expect(focus.focused && focus.visible).toBe(true);
    expect(behind1.zIndex).toBeGreaterThan(behind5.zIndex);
    expect(focus.zIndex).toBeGreaterThan(behind1.zIndex);
    expect(front.flipped).toBe(true);
    expect(slotPose(20).visible).toBe(false);
    expect(slotPose(-9).visible).toBe(false);
    expect(slotPose(2, true).transform).not.toContain('rotateX');
  });

  it('보기 설정 기억: 처음엔 기본값, 이상한 값은 무시', () => {
    const store = (v: string | null) => ({ getItem: () => v });
    expect(readPref('k', ['crate', 'grid'] as const, 'crate', store(null))).toBe('crate');
    expect(readPref('k', ['crate', 'grid'] as const, 'crate', store('grid'))).toBe('grid');
    expect(readPref('k', ['crate', 'grid'] as const, 'crate', store('weird'))).toBe('crate');
    expect(readPref('k', ['crate', 'grid'] as const, 'crate', { getItem: () => { throw new Error('blocked'); } })).toBe('crate');
  });
});
