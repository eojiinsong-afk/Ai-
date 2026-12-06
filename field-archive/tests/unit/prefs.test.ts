import { describe, expect, it } from 'vitest';
import { filterProjects, readPref } from '../../src/web/lib/prefs';

const rec = (id: string, category: '건축' | '전시' | null = '건축') => ({ id, category });

describe('화면 설정·분야 필터', () => {
  const books = [rec('a'), rec('b', '전시'), rec('c'), rec('d', '전시'), rec('e', null)];
  it('분야 필터: ALL / ARCH / EXH', () => {
    expect(filterProjects(books, 'all').map((b) => b.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(filterProjects(books, 'arch').map((b) => b.id)).toEqual(['a', 'c']);
    expect(filterProjects(books, 'exh').map((b) => b.id)).toEqual(['b', 'd']);
  });
  it('기억한 값: 없거나 이상하면 기본값, 저장소가 막혀도 괜찮다', () => {
    const store = (v: string | null) => ({ getItem: () => v });
    expect(readPref('k', ['pile', 'grid'] as const, 'pile', store(null))).toBe('pile');
    expect(readPref('k', ['pile', 'grid'] as const, 'pile', store('grid'))).toBe('grid');
    expect(readPref('k', ['pile', 'grid'] as const, 'pile', store('weird'))).toBe('pile');
    expect(readPref('k', ['pile', 'grid'] as const, 'pile', { getItem: () => { throw new Error('blocked'); } })).toBe('pile');
  });
});
