import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { ConfirmModal, DropOverlay, Toasts } from './components/Overlays';
import { SubNav, SystemFooter, TopBar } from './components/Shell';
import { CatalogStrip } from './components/Catalog';
import { PdfReady } from './components/Tray';
import { useIntake } from './lib/intake-store';
import { useTray } from './lib/tray-store';
import { dropOnBook, dropOnLibrary } from './lib/drop-actions';
import { entriesFromDataTransfer } from './lib/drop-dom';
import { groupDropped } from './lib/folder-drop';
import { putPhoto, useLive } from './lib/live';
import { useRoute } from './lib/router';
import { showError, useUi } from './lib/store';
import { onUploaded, releasePreview, useUploads } from './lib/uploads';
import { ArchiveView } from './views/Archive';
import { appendMemoFiles, IntakeView } from './views/Intake';
import { MapView } from './views/MapView';
import { OutputView } from './views/Output';
import { Reader } from './views/Reader';
import { Tracks } from './views/Tracks';
import { TrainingView } from './views/Training';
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

  const onIntake = route.name === 'intake';
  const pdfDone = useTray((s) => s.done);
  const dragging = useWindowDrop(async (dt) => {
    try {
      const { entries, files } = entriesFromDataTransfer(dt);
      const groups = await groupDropped(entries, files);
      if (onIntake) {
        const n = useIntake.getState().add(groups.flatMap((g) => g.files));
        const side = groups.flatMap((g) => g.side ?? []);
        if (side.length) await appendMemoFiles(side);
        if (!n && !side.length) useUi.getState().toast('사진 파일이 없습니다 (jpg · heic · png …)', 'error');
      } else if (bookId) dropOnBook(bookId, groups);
      else await dropOnLibrary(qc, groups);
    } catch (err) {
      showError(err);
    }
  });

  const view =
    route.name === 'intake' ? (
      <IntakeView />
    ) : route.name === 'output' ? (
      <OutputView />
    ) : route.name === 'training' ? (
      <TrainingView />
    ) : route.name === 'map' ? (
      <MapView />
    ) : route.name === 'book' ? (
      <Reader id={route.id} />
    ) : route.name === 'tracks' ? (
      <Tracks recordId={null} />
    ) : (
      <ArchiveView />
    );

  return (
    <>
      {/* 화면 고정: 바깥 페이지는 스크롤하지 않고, 안쪽 목록·옆 패널만 따로 스크롤한다 */}
      <div className="app-frame">
        <TopBar />
        <SubNav />
        {(route.name === 'library' || route.name === 'tracks') && <CatalogStrip />}
        <main className={`app-shell route-${route.name}`}>{view}</main>
        <SystemFooter />
      </div>
      {pdfDone && <PdfReady />}
      <ConfirmModal />
      <Toasts />
      {dragging &&
        !onIntake &&
        (bookId ? (
          <DropOverlay label="이 문헌철에 도판 추가" sub="사진 여러 장 + 글 메모(.txt · .md) — 이 문헌철에 바로 들어갑니다" />
        ) : (
          <DropOverlay label="접수" sub="사진 · 글 메모(.txt) — 폴더 하나 = 문헌철 하나, 낱장은 접수 화면으로 (녹음은 접수 화면의 [● 녹음 시작])" />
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
