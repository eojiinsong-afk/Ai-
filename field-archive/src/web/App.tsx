import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { KeysModal } from './components/KeysModal';
import { ConfirmModal, DropOverlay, Toasts } from './components/Overlays';
import { Header, StatusBar } from './components/Shell';
import { PostIt } from './components/PostIt';
import { useIntake } from './lib/intake-store';
import { dropOnBook, dropOnLibrary } from './lib/drop-actions';
import { entriesFromDataTransfer } from './lib/drop-dom';
import { groupDropped } from './lib/folder-drop';
import { putPhoto, useLive } from './lib/live';
import { api } from './lib/api';
import { shouldAutoAsk, takeReopen, useKeys } from './lib/keys-store';
import { go, type Route, useRoute } from './lib/router';
import { showError, useUi } from './lib/store';
import { onUploaded, releasePreview, useUploads } from './lib/uploads';
import { FolderColumn } from './views/Folders';
import { appendMemoFiles, IntakeView } from './views/Intake';
import { MapColumn } from './views/MapColumn';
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
  useKeyPrompt();

  // 레코드 화면에 있으면 검색은 그 레코드 안에서 (IN: … × 로 풀 수 있음)
  const bookId = route.name === 'book' ? route.id : null;
  useEffect(() => useUi.getState().setScope(bookId), [bookId]);

  // 13단계: 한 화면 3단 작업대 — 사진은 어디에 놓아도 오른쪽 [추가] 로 (열린 서류철 위에 놓으면 그 서류철에)
  const dragging = useWindowDrop(async (dt, target) => {
    try {
      const { entries, files } = entriesFromDataTransfer(dt);
      const groups = await groupDropped(entries, files);
      const overFolder = bookId && target?.closest('.col-folders');
      if (overFolder) return dropOnBook(bookId, groups);
      if (groups.some((g) => g.folderName) && !bookId) return void (await dropOnLibrary(qc, groups));
      const n = useIntake.getState().add(groups.flatMap((g) => g.files));
      const side = groups.flatMap((g) => g.side ?? []);
      if (side.length) await appendMemoFiles(side);
      if (!n && !side.length) useUi.getState().toast('사진 파일이 없습니다 (jpg · heic · png …)', 'error');
    } catch (err) {
      showError(err);
    }
  });

  // AI 훈련 창을 닫으면 그 전 화면으로
  const lastRoute = useRef<Route>({ name: 'library' });
  if (route.name !== 'training') lastRoute.current = route;
  // 좁은 화면(세로로 쌓임)에서 #/map · #/intake 로 오면 그 열로 내려간다
  useEffect(() => {
    const id = route.name === 'map' ? 'col-map' : route.name === 'intake' ? 'col-intake' : route.name === 'book' ? 'col-folders' : null;
    if (id && window.matchMedia('(max-width: 1100px)').matches) document.querySelector(`.${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [route]);

  return (
    <>
      <div className="ws-frame">
        <Header />
        <main className="ws-grid">
          <MapColumn openId={bookId} />
          <FolderColumn openId={bookId} />
          <section className="ws-col col-intake" aria-label="추가 / Intake">
            <IntakeView />
          </section>
        </main>
        <StatusBar />
      </div>
      <PostIt />
      {route.name === 'training' && (
        <div className="modal-backdrop training-modal" onMouseDown={(e) => e.target === e.currentTarget && go(lastRoute.current)}>
          <div className="modal training-sheet" role="dialog" aria-modal="true" aria-label="AI 훈련">
            <button type="button" className="col-tool modal-close" onClick={() => go(lastRoute.current)}>
              × 닫기
            </button>
            <TrainingView />
          </div>
        </div>
      )}
      <KeysModal />
      <ConfirmModal />
      <Toasts />
      {dragging && <DropOverlay label="추가" sub="사진 · 글 메모(.txt) → 오른쪽 [추가] 칸에 담깁니다 · 폴더 하나 = 서류철 하나 · 열린 서류철 위에 놓으면 그 서류철에" />}
    </>
  );
}

/** 키 설정 창: 새로 고치기 전에 열려 있었으면 다시 열고, Gemini 키가 없으면 이 탭에서 한 번 저절로 연다 */
function useKeyPrompt() {
  const { data } = useQuery({ queryKey: ['config'], queryFn: api.config, staleTime: 60_000 });
  useEffect(() => {
    const n = takeReopen();
    if (!n) return;
    useKeys.getState().setNotice(n);
    useKeys.getState().show();
  }, []);
  useEffect(() => {
    if (data && !data.geminiKeySet && !useKeys.getState().open && shouldAutoAsk()) useKeys.getState().show();
  }, [data]);
}

/** 창 어디에 끌어 와도 받는다. 끌고 있는 동안 true */
function useWindowDrop(onDrop: (dt: DataTransfer, target: Element | null) => void) {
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
      if (e.dataTransfer) handler.current(e.dataTransfer, e.target instanceof Element ? e.target : null);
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
