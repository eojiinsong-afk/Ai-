/**
 * 실시간 소식 받기 — 서버가 보내는 분석 시작·완료, 사진 추가 등을 받아 화면을 바로 고친다.
 * 연결이 끊기면 브라우저가 2초 뒤 저절로 다시 잇고, 다시 이어지면 전체를 새로 받는다.
 */
import { type QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { BookDetail, LiveEvent, Photo, PhotoDetail, SearchResult } from './api';
import { DEMO_NOTICE_STOPPED, reloadAfterDemoReset } from './demo';
import { useKeys } from './keys-store';
import { useUi } from './store';
import { useScan } from './scan-store';
import { useTray } from './tray-store';
import { useCatalog } from './catalog-store';
import { play } from './sound';
import { type DropNotice, fetchDrop, placeDrop } from './airdrop';

/** 캐시에 든 사진 하나를 바꿔 끼운다 */
export function putPhoto(qc: QueryClient, photo: Photo) {
  qc.setQueryData<BookDetail>(['book', photo.bookId], (d) => {
    if (!d) return d;
    const exists = d.photos.some((p) => p.id === photo.id);
    const photos = exists ? d.photos.map((p) => (p.id === photo.id ? photo : p)) : [...d.photos, photo];
    return { ...d, photos };
  });
  qc.setQueryData<PhotoDetail>(['photo', photo.id], (d) => (d ? { ...d, photo } : d));
  // 모든 트랙 · 검색 결과 화면에 떠 있는 같은 사진도 바로 바꾼다
  qc.setQueriesData<SearchResult>({ queryKey: ['search'] }, (d) =>
    d && d.items.some((p) => p.id === photo.id) ? { ...d, items: d.items.map((p) => (p.id === photo.id ? photo : p)) } : d,
  );
}

function patchStatus(qc: QueryClient, bookId: string, photoId: string, patch: Partial<Photo>) {
  qc.setQueryData<BookDetail>(['book', bookId], (d) =>
    d ? { ...d, photos: d.photos.map((p) => (p.id === photoId ? { ...p, ...patch } : p)) } : d,
  );
  qc.setQueryData<PhotoDetail>(['photo', photoId], (d) => (d ? { ...d, photo: { ...d.photo, ...patch } } : d));
  qc.setQueriesData<SearchResult>({ queryKey: ['search'] }, (d) =>
    d && d.items.some((p) => p.id === photoId) ? { ...d, items: d.items.map((p) => (p.id === photoId ? { ...p, ...patch } : p)) } : d,
  );
}

const refreshLists = (qc: QueryClient) => {
  void qc.invalidateQueries({ queryKey: ['plates'] });
  void qc.invalidateQueries({ queryKey: ['books'] });
  void qc.invalidateQueries({ queryKey: ['search'] });
  void qc.invalidateQueries({ queryKey: ['tags'] });
  void qc.invalidateQueries({ queryKey: ['state'] });
};

/** 15단계: AirDrop 으로 받은 파일을 3열 접수 칸에 */
async function receiveDrop(d: DropNotice): Promise<void> {
  try {
    await placeDrop(await fetchDrop(d), d.kind);
    play('key');
    useUi.getState().toast(`AirDrop · ${d.name}`);
  } catch (err) {
    useUi.getState().toast(`AirDrop · ${d.name} — ${(err as Error).message}`, 'error');
  }
}

export function handleLive(qc: QueryClient, e: LiveEvent | { type: 'hello' }) {
  const ui = useUi.getState();
  switch (e.type) {
    case 'hello':
      return;
    case 'photo-added':
      putPhoto(qc, e.photo);
      void qc.invalidateQueries({ queryKey: ['state'] }); // 위쪽 진행 막대의 전체 장수
      void qc.invalidateQueries({ queryKey: ['search'] });
      return;
    case 'photo-updated':
      putPhoto(qc, e.photo);
      void qc.invalidateQueries({ queryKey: ['plates'] });
      useTray.getState().patch(e.photo);
      void qc.invalidateQueries({ queryKey: ['search'] });
      void qc.invalidateQueries({ queryKey: ['tags'] });
      return;
    case 'photo-deleted':
      qc.setQueryData<BookDetail>(['book', e.bookId], (d) => (d ? { ...d, photos: d.photos.filter((p) => p.id !== e.photoId) } : d));
      if (ui.openPhotoId === e.photoId) ui.openPhoto(null);
      useTray.getState().prune((t) => t.id !== e.photoId);
      refreshLists(qc);
      return;
    case 'demo-reset':
      reloadAfterDemoReset(e.stoppedAnalysis ? DEMO_NOTICE_STOPPED : undefined);
      return;
    case 'settings-changed':
      void qc.invalidateQueries({ queryKey: ['config'] });
      void qc.invalidateQueries({ queryKey: ['state'] });
      void qc.invalidateQueries({ queryKey: ['keys'] });
      if (e.keys.includes('VITE_KAKAO_JS_KEY') && !useKeys.getState().open) ui.toast('카카오 키 변경 — ⌘R');
      return;
    case 'airdrop':
      qc.setQueryData(['airdrop'], { on: e.on, dir: e.dir });
      return;
    case 'airdrop-file':
      void receiveDrop(e);
      return;
    case 'training-changed':
      void qc.invalidateQueries({ queryKey: ['training'] });
      return;
    case 'books-changed':
      void qc.invalidateQueries({ queryKey: ['places'] });
      void qc.invalidateQueries({ queryKey: ['books'] });
      void qc.invalidateQueries({ queryKey: ['catalog'] });
      void qc.invalidateQueries({ queryKey: ['book'] });
      return;
    case 'dossier':
      useCatalog.getState().setRunning(e.bookId, false);
      void qc.invalidateQueries({ queryKey: ['places'] });
      void qc.invalidateQueries({ queryKey: ['books'] });
      void qc.invalidateQueries({ queryKey: ['book', e.bookId] });
      void qc.invalidateQueries({ queryKey: ['catalog'] });
      void qc.invalidateQueries({ queryKey: ['photo'] }); // 도판 카드의 서지(채집 디테일 제안)
      if (e.status === 'done') ui.toast(`통합 분석 완료 · ${e.callNumber ?? ''}`);
      else ui.toast(`통합 분석 실패 — ${e.error ?? ''}`, 'error');
      return;
    case 'class-registered':
      useCatalog.getState().registered(e.name, e.callNumber);
      play('complete');
      void qc.invalidateQueries({ queryKey: ['catalog'] });
      return;
    case 'queue': {
      const q = e.event;
      if (q.type === 'started') {
        ui.setAnalyzing({ photoId: q.photoId, filename: q.filename, remaining: q.remaining });
        useScan.getState().feed({ type: 'started', photoId: q.photoId, remaining: q.remaining });
        patchStatus(qc, q.bookId, q.photoId, { analysisStatus: 'processing' });
      } else if (q.type === 'done') {
        putPhoto(qc, q.photo);
        ui.markDone(q.photo.id);
        useScan.getState().feed({ type: 'done' }, q.photo);
        refreshLists(qc);
      } else if (q.type === 'failed') {
        patchStatus(qc, q.bookId, q.photoId, { analysisStatus: 'failed', analysisError: q.error });
        ui.toast(`${q.filename} 분석 실패 — ${q.hint}`, 'error');
        useScan.getState().feed({ type: 'failed' });
        refreshLists(qc);
      } else if (q.type === 'paired') {
        void qc.invalidateQueries({ queryKey: ['book', q.bookId] });
        void qc.invalidateQueries({ queryKey: ['photo'] });
      } else if (q.type === 'paused') {
        ui.setAnalyzing(null);
        useScan.getState().feed({ type: 'paused' });
        ui.toast(`분석을 잠시 멈췄습니다 — ${q.reason}`, 'error');
        void qc.invalidateQueries({ queryKey: ['state'] });
        void qc.invalidateQueries({ queryKey: ['book'] });
      } else if (q.type === 'resumed') {
        ui.toast('AI 재연결 · 분석 이어감');
        void qc.invalidateQueries({ queryKey: ['state'] });
      } else if (q.type === 'idle' || q.type === 'stopped') {
        ui.setAnalyzing(null);
        useScan.getState().feed({ type: q.type });
        void qc.invalidateQueries({ queryKey: ['state'] });
      }
      return;
    }
  }
}

export function useLive(qc: QueryClient) {
  useEffect(() => {
    const es = new EventSource('/api/events');
    let wasDown = false;
    es.onmessage = (m) => {
      try {
        handleLive(qc, JSON.parse(m.data as string));
      } catch {
        /* 알 수 없는 소식은 무시 */
      }
    };
    es.onerror = () => {
      wasDown = true;
    };
    es.onopen = () => {
      if (wasDown) {
        wasDown = false;
        void qc.invalidateQueries();
      }
    };
    return () => es.close();
  }, [qc]);
}
