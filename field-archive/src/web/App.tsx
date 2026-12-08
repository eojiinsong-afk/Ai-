import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { LaserCursor } from './components/Laser';
import { ConfirmModal, DropOverlay, Toasts } from './components/Overlays';
import { SystemFooter, TopBar } from './components/Shell';
import { ScanCompleteBanner } from './components/ScanMonitor';
import { CatalogStrip, ClassStamp } from './components/Catalog';
import { Tray } from './components/Tray';
import { dropOnBook, dropOnLibrary } from './lib/drop-actions';
import { entriesFromDataTransfer } from './lib/drop-dom';
import { groupDropped } from './lib/folder-drop';
import { putPhoto, useLive } from './lib/live';
import { useRoute } from './lib/router';
import { showError, useUi } from './lib/store';
import { onUploaded, releasePreview, useUploads } from './lib/uploads';
import { MapView } from './views/MapView';
import { TableView } from './views/Table';
import { Tracks } from './views/Tracks';
import { installUiSounds } from './lib/sound';

export function App() {
  const qc = useQueryClient();
  const route = useRoute();
  useLive(qc);

  // 올린 사진은 올리기 카드에서 진짜 사진 카드로 바꿔 끼운다
  useEffect(() => {
    const off = onUploaded((item, result) => {
        if (result?.status === 'added') {
          putPhoto(qc, result.photo);
          releasePreview(item);
          useUploads.setState((s) => ({ items: s.items.filter((i) => i.id !== item.id) }));
          void qc.invalidateQueries({ queryKey: ['books'] });
      } else releasePreview(item);
    });
    return () => {
      off();
    };
  }, [qc]);

  // 효과음 (클릭 틱 · 조준 블립 · 스캔 스윕)
  useEffect(() => installUiSounds(), []);

  // 레코드 화면에 있으면 검색은 그 레코드 안에서 (IN: … × 로 풀 수 있음)
  const bookId = route.name === 'book' ? route.id : null;
  useEffect(() => useUi.getState().setScope(bookId), [bookId]);

  const dragging = useWindowDrop(async (dt) => {
    try {
      const { entries, files } = entriesFromDataTransfer(dt);
      const groups = await groupDropped(entries, files);
      if (bookId) dropOnBook(bookId, groups);
      else await dropOnLibrary(qc, groups);
    } catch (err) {
      showError(err);
    }
  });

  return (
    <>
      {/* 화면 고정: 바깥 페이지는 스크롤하지 않고, 안쪽 목록·옆 패널만 따로 스크롤한다 */}
      <div className="app-frame">
        <TopBar />
        <CatalogStrip />
        <main className="app-shell">{route.name === 'library' ? <TableView /> : route.name === 'map' ? <MapView /> : <Tracks recordId={bookId} />}</main>
        <SystemFooter />
      </div>
      <Tray />
      <LaserCursor />
      <ConfirmModal />
      <Toasts />
      <ScanCompleteBanner />
      <ClassStamp />
      {dragging &&
        (bookId ? (
          <DropOverlay label="신규 접수 · 이 문헌철에" sub="도판(사진) 여러 장 + 음성 메모 1개 또는 글 메모(.txt) — 이 문헌철에 바로 들어갑니다" />
        ) : (
          <DropOverlay label="신규 접수" sub="도판 여러 장 + 음성 메모(.m4a) 1개 또는 글 메모(.txt) · 폴더 하나 = 문헌철 하나 · 메모·음성이 있으면 통합 분석까지" />
        ))}
    </>
  );
}

/** 창 어디에 끌어 와도 받는다. 끌고 있는 동안 true */
function useWindowDrop(onDrop: (dt: DataTransfer) => void) {
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);
  const handler = useRef(onDrop);
  handler.current = onDrop;
  useEffect(() => {
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth.current++;
      setDragging(true);
    };
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setDragging(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth.current = 0;
      setDragging(false);
      if (e.dataTransfer) handler.current(e.dataTransfer);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, []);
  return dragging;
}
