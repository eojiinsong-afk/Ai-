/** 6단계: 공유 트레이 계산 + PDF 짜임 (화면·서버와 떨어진 부분) */
import { describe, expect, it } from 'vitest';
import { chunk, exportFileName, groupByRecord, groupStartPages, parseCaption, periodOf, planPages, uniqueName } from '../../src/server/export/layout';
import { photoRows } from '../../src/server/export/pdf';
import type { Photo } from '../../src/server/db/repo/photos';
import { addEntries, addKeywords, autoTitle, formatBytes, groupEntries, moveEntry, moveGroup, removeIds, type TrayEntry } from '../../src/web/lib/tray';

const e = (id: string, bookId: string): TrayEntry => ({ id, bookId, thumbKey: `thumbs/${id}.webp`, title: id, filename: `${id}.jpg` });
const ids = (l: TrayEntry[]) => l.map((x) => x.id).join(' ');

describe('공유 트레이', () => {
  it('담기: 중복은 한 번만, 같은 레코드 사진은 그 묶음에 모인다', () => {
    let r = addEntries([], [e('a1', 'A'), e('b1', 'B'), e('a2', 'A')]);
    expect(ids(r.list)).toBe('a1 a2 b1');
    expect([r.added, r.skipped]).toEqual([3, 0]);
    // 키워드 B 로 또 담기 — a1 은 이미 있음, a3 는 A 묶음 끝으로
    r = addEntries(r.list, [e('a1', 'A'), e('c1', 'C'), e('a3', 'A')]);
    expect(ids(r.list)).toBe('a1 a2 a3 b1 c1');
    expect([r.added, r.skipped]).toEqual([2, 1]);
    expect(groupEntries(r.list).map((g) => [g.bookId, g.entries.length])).toEqual([['A', 3], ['B', 1], ['C', 1]]);
  });

  it('빼기 · 순서 바꾸기 (사진은 같은 레코드 안에서만, 레코드는 위아래로)', () => {
    const list = addEntries([], [e('a1', 'A'), e('a2', 'A'), e('a3', 'A'), e('b1', 'B'), e('c1', 'C')]).list;
    expect(ids(removeIds(list, ['a2', 'c1']))).toBe('a1 a3 b1');
    expect(ids(moveEntry(list, 'a3', 'a1'))).toBe('a3 a1 a2 b1 c1');
    expect(ids(moveEntry(list, 'a1', 'b1'))).toBe(ids(list)); // 다른 레코드로는 못 옮김
    expect(ids(moveGroup(list, 'C', -1))).toBe('a1 a2 a3 c1 b1');
    expect(ids(moveGroup(list, 'A', -1))).toBe(ids(list)); // 맨 위는 그대로
  });

  it('표지 제목 자동: 키워드 2개 + 첫 장소 외 N곳', () => {
    expect(autoTitle(['노출콘크리트', '회랑', '천창'], ['공간 사옥', '경복궁', '리움'])).toBe('노출콘크리트 · 회랑 — 공간 사옥 외 2곳');
    expect(autoTitle([], ['공간 사옥'])).toBe('공간 사옥');
    expect(autoTitle(['드로잉'], [])).toBe('드로잉');
    expect(autoTitle([], [])).toBe('FIELD ARCHIVE SHARE');
    expect(addKeywords(['회랑'], ['회랑', ' 천창 ', ''])).toEqual(['회랑', '천창']);
    expect(formatBytes(8.2 * 1024 * 1024)).toBe('8.2MB');
    expect(formatBytes(900)).toBe('1KB');
  });
});

describe('PDF 짜임', () => {
  const photos = (book: string, n: number) => Array.from({ length: n }, (_, i) => ({ id: `${book}${i}`, bookId: book }));

  it('레코드가 1곳이면 표지 → 바로 사진 페이지 (차례·칸막이 없음)', () => {
    const pages = planPages(groupByRecord(photos('A', 5)), 2);
    expect(pages.map((p) => p.kind)).toEqual(['cover', 'divider', 'photos', 'photos', 'photos']);
    expect(pages.filter((p) => p.kind === 'photos').map((p) => (p.kind === 'photos' ? p.photos.length : 0))).toEqual([2, 2, 1]);
  });

  it('2곳 이상이면 차례 + 레코드마다 칸막이, 차례에 시작 페이지', () => {
    const groups = groupByRecord([...photos('A', 3), ...photos('B', 4), { id: 'A9', bookId: 'A' }]);
    expect(groups.map((g) => [g.bookId, g.photos.length])).toEqual([['A', 4], ['B', 4]]);
    const pages = planPages(groups, 4);
    expect(pages.map((p) => p.kind)).toEqual(['cover', 'contents', 'divider', 'photos', 'divider', 'photos']);
    expect(groupStartPages(pages)).toEqual([3, 5]);
    expect(planPages(groups, 1).length).toBe(2 + 2 + 8);
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });

  it('작품 캡션 → 작가 · 작품명 · 연도', () => {
    expect(parseCaption('김수근, 공간 사옥 모형 (1971)')).toMatchObject({ artist: '김수근', work: '공간 사옥 모형', year: '1971' });
    expect(parseCaption('이우환, 「관계항」 (1968-1972)')).toMatchObject({ artist: '이우환', work: '관계항', year: '1968-1972' });
    expect(parseCaption('무제 (2019)')).toMatchObject({ artist: null, work: '무제', year: '2019' });
    expect(parseCaption('전시 서문 첫 줄')).toMatchObject({ artist: null, work: null, year: null, raw: '전시 서문 첫 줄' });
  });

  it('조사표: 날짜·장소·카메라·태그·메모 + 캡션 짝 (빈 줄은 뺀다)', () => {
    const photo = {
      bookId: 'b',
      capturedAt: '2026-04-11T15:10:00',
      metadata: { gps: { lat: 37.5745, lng: 126.9797, alt: null }, make: 'RICOH', model: 'GR III', lensModel: null },
      tags: ['건축모형'],
      extraTags: ['목재'],
      description: '',
    } as unknown as Photo;
    const rows = photoRows(photo, { title: '김수근 전시' } as never, { artist: '김수근', work: '공간 사옥 모형', year: '1971', raw: '' });
    expect(rows.map(([k]) => k)).toEqual(['DATE', 'PLACE', 'CAMERA', 'TAGS', 'ARTIST', 'WORK', 'YEAR']);
    expect(rows[0]![1]).toBe('2026.04.11 / 15:10');
    expect(rows[1]![1]).toMatch(/^김수근 전시 \/ 37°34′28\.2″N 126°58′46\.9″E$/);
    expect(rows[3]![1]).toBe('건축모형 · 목재');
    expect(photoRows(photo, undefined, { artist: null, work: null, year: null, raw: '전시 서문' }).map(([k]) => k)).toContain('CAPTION');
  });

  it('파일 이름: 날짜_제목.pdf, 겹치면 -2', () => {
    const d = new Date(2026, 11, 5);
    expect(exportFileName('노출콘크리트 · 회랑 — 공간 사옥 외 2곳', d)).toBe('2026-12-05_노출콘크리트_회랑_공간사옥외2곳.pdf');
    expect(exportFileName('../../etc/passwd', d)).toBe('2026-12-05_etcpasswd.pdf');
    expect(exportFileName('', d)).toBe('2026-12-05_FIELD-ARCHIVE.pdf');
    expect(uniqueName('a.pdf', (n) => n === 'a.pdf' || n === 'a-2.pdf')).toBe('a-3.pdf');
    expect(periodOf(['2026.05', null, '2024.03'])).toBe('2024.03 — 2026.05');
    expect(periodOf([null])).toBe('UNDATED');
  });
});
