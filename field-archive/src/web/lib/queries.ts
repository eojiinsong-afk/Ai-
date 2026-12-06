/** 여러 화면이 함께 쓰는 서버 질의 */
import type { GpsNote } from '../../server/images/gps-note';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { api, type Photo, type SearchParams } from './api';
import { centroid, type LatLng } from './geo';
import { recordNumbers } from './records';

export const ALL_TRACKS: SearchParams = { q: '', tags: [], domain: null, bookId: null, limit: 1000 };

export const useBooks = () => useQuery({ queryKey: ['books'], queryFn: api.books });

/** 모든 사진 (최근 촬영 순, 최대 1000장) — 모든 트랙 화면과 지도가 함께 쓴다 */
export const useAllTracks = (enabled = true) =>
  useQuery({ queryKey: ['search', ALL_TRACKS], queryFn: () => api.search(ALL_TRACKS), enabled, placeholderData: keepPreviousData });

/** 레코드 번호 001 … */
export function useRecordNumbers() {
  const { data } = useBooks();
  return useMemo(() => recordNumbers(data?.books ?? []), [data]);
}

const gpsOf = (p: Photo): LatLng | null => (p.metadata.gps ? { lat: p.metadata.gps.lat, lng: p.metadata.gps.lng } : null);

/** 레코드마다 GPS 가 있는 사진들의 가운데 좌표 */
export function useRecordPlaces() {
  const { data } = useAllTracks();
  return useMemo(() => {
    const byBook = new Map<string, { points: LatLng[]; first: Photo }>();
    for (const p of data?.items ?? []) {
      const g = gpsOf(p);
      if (!g) continue;
      const e = byBook.get(p.bookId);
      if (e) e.points.push(g);
      else byBook.set(p.bookId, { points: [g], first: p });
    }
    return new Map([...byBook].map(([id, e]) => [id, { center: centroid(e.points)!, count: e.points.length, firstPhotoId: e.first.id }]));
  }, [data]);
}

/** 위치 없는 사진들의 '없는 이유' (레코드마다) — NO GPS 칸에 보여 준다 */
export function useBookGpsNotes() {
  const { data } = useAllTracks();
  return useMemo(() => {
    const m = new Map<string, Array<GpsNote | undefined>>();
    for (const p of data?.items ?? []) {
      if (p.metadata.gps) continue;
      const note = (p.metadata as { gpsNote?: GpsNote }).gpsNote;
      const list = m.get(p.bookId);
      if (list) list.push(note);
      else m.set(p.bookId, [note]);
    }
    return m;
  }, [data]);
}

/** 레코드마다 사진 파일 이름 (GPS 없는 레코드의 장소 이름 찾기용) */
export function useBookFilenames() {
  const { data } = useAllTracks();
  return useMemo(() => {
    const m = new Map<string, string[]>();
    for (const p of data?.items ?? []) {
      const list = m.get(p.bookId);
      if (list) list.push(p.filename);
      else m.set(p.bookId, [p.filename]);
    }
    return m;
  }, [data]);
}
