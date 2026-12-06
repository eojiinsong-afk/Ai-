import { describe, expect, it } from 'vitest';
import { centroid, project, toDms } from '../../src/web/lib/geo';
import { filterTracks, groupTracksByRecord, queueProgress, recordNumbers, sortRecords, stamp, trackStatus } from '../../src/web/lib/records';

const rec = (id: string, visitYm: string | null, createdAt = '2026-01-01') => ({ id, visitYm, createdAt });

describe('레코드 번호와 정렬', () => {
  const books = [rec('a', '2026.03'), rec('b', null), rec('c', '2026.05'), rec('d', '2025.11')];
  it('최신 순서로 001부터 매기고, 연월 없는 레코드는 맨 뒤', () => {
    const n = recordNumbers(books);
    expect([n.get('c'), n.get('a'), n.get('d'), n.get('b')]).toEqual(['001', '002', '003', '004']);
  });
  it('오래된 순서로 뒤집어도 연월 없는 레코드는 여전히 뒤', () => {
    expect(sortRecords(books, false).map((b) => b.id)).toEqual(['d', 'a', 'c', 'b']);
  });
});

describe('트랙 칸 나누기', () => {
  const t = (domain: '건축' | '전시' | null, analysisStatus: 'pending' | 'processing' | 'done' | 'failed') => ({ domain, analysisStatus });
  const list = [t('건축', 'done'), t('전시', 'done'), t(null, 'processing'), t(null, 'pending')];
  it('ANALYZING 은 대기·분석 중만', () => expect(filterTracks(list, 'analysis')).toHaveLength(2));
  it('분야가 없는 사진은 레코드 분야를 따른다', () => {
    expect(filterTracks(list, 'arch', () => '건축')).toHaveLength(3);
    expect(filterTracks(list, 'exh', () => '건축')).toHaveLength(1);
  });
  it('상태 글자', () => {
    expect(trackStatus({ analysisStatus: 'processing', edited: false })).toBe('SCANNING');
    expect(trackStatus({ analysisStatus: 'done', edited: true })).toBe('EDITED');
    expect(trackStatus({ analysisStatus: 'done', edited: false })).toBe('VERIFIED');
  });
});

describe('표시 글자', () => {
  it('촬영 시각', () => {
    expect(stamp('2026-03-18T14:32:05')).toBe('2026.03.18 / 14:32');
    expect(stamp(null)).toBe('');
  });
  it('분석 진행', () => {
    expect(queueProgress({ pending: 2, processing: 1, done: 8, failed: 1 })).toEqual({ done: 9, total: 12, ratio: 0.75, busy: true });
    expect(queueProgress(undefined).busy).toBe(false);
  });
});

describe('GPS', () => {
  it('도·분·초', () => {
    expect(toDms({ lat: 37.566, lng: 126.978 })).toBe(`37°33'57.6"N / 126°58'40.8"E`);
    expect(toDms({ lat: -33.8568, lng: -70.5 })).toBe(`33°51'24.5"S / 70°30'00.0"W`);
  });
  it('가운데 점', () => expect(centroid([{ lat: 1, lng: 2 }, { lat: 3, lng: 4 }])).toEqual({ lat: 2, lng: 3 }));
  it('지도판 위치: 북쪽이 위, 가장자리 띄움, 점 하나면 가운데', () => {
    const [a, b] = project([{ lat: 37.6, lng: 126.9 }, { lat: 37.5, lng: 127.1 }], 10);
    expect(a).toEqual({ x: 10, y: 10 });
    expect(b).toEqual({ x: 90, y: 90 });
    expect(project([{ lat: 1, lng: 1 }])).toEqual([{ x: 50, y: 50 }]);
  });
});

describe('02 TRACKS 폴더별 보기', () => {
  it('레코드마다 묶고, 사진 번호는 전체 순서 그대로, 묶음은 레코드 번호 순서', () => {
    const t = (id: string, bookId: string) => ({ id, bookId });
    const list = [t('a', 'B2'), t('b', 'B1'), t('c', 'B2'), t('d', 'B3')];
    const no: Record<string, string> = { B1: '001', B2: '002', B3: '003' };
    const g = groupTracksByRecord(list, (id) => no[id] ?? '999');
    expect(g.map((x) => x.bookId)).toEqual(['B1', 'B2', 'B3']);
    expect(g[1]!.items.map((x) => [x.track.id, x.index])).toEqual([['a', 1], ['c', 3]]);
    // 순서 정보가 없으면 처음 나온 순서
    expect(groupTracksByRecord(list).map((x) => x.bookId)).toEqual(['B2', 'B1', 'B3']);
    expect(groupTracksByRecord([])).toEqual([]);
  });
});
