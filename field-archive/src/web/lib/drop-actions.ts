/** 놓은(또는 고른) 사진을 어디에 넣을지 정한다 */
import type { QueryClient } from '@tanstack/react-query';
import { api } from './api';
import type { DropGroup } from './folder-drop';
import { isSideFile, isUploadCandidate } from './folder-drop';
import { ymOf } from './format';
import { go } from './router';
import { showError, useUi } from './store';
import { useTableSelection } from './table-store';
import { earliestCapture, enqueueUploads, useUploads } from './uploads';
import { AUDIO_EXT } from './api';
import { useCatalog } from './catalog-store';

/** 이 문헌철의 사진 올리기가 모두 끝나면 한 번 부른다 */
function afterUploads(bookId: string, fn: () => void) {
  const busy = () => useUploads.getState().items.some((i) => i.bookId === bookId && (i.status === 'waiting' || i.status === 'uploading'));
  if (!busy()) return fn();
  const off = useUploads.subscribe(() => {
    if (busy()) return;
    off();
    fn();
  });
}

/**
 * 함께 놓은 음성·글 메모를 문헌철에 붙이고, 사진 올리기가 끝나면 통합 분석(청구기호·서지)을 시작한다.
 * 메모·음성이 없으면 아무것도 하지 않는다 (사진만 놓았을 때는 예전처럼 사진 분석만).
 */
export async function attachSide(bookId: string, side: File[] | undefined) {
  if (!side?.length) return;
  const ui = useUi.getState();
  const audio = side.find((f) => AUDIO_EXT.test(f.name));
  const memos = side.filter((f) => !AUDIO_EXT.test(f.name));
  try {
    if (audio) await api.uploadAudio(bookId, audio);
    if (memos.length) {
      const text = (await Promise.all(memos.map((f) => f.text()))).join('\n').trim();
      if (text) await api.setMemo(bookId, text);
    }
    ui.toast(`${[audio ? `음성 메모 '${audio.name}'` : '', memos.length ? `글 메모 ${memos.length}개` : ''].filter(Boolean).join(' · ')} 접수 — 사진이 다 올라가면 통합 분석을 시작합니다`);
  } catch (err) {
    showError(err);
    return;
  }
  afterUploads(bookId, () => {
    useCatalog.getState().setRunning(bookId, true);
    api.startDossier(bookId).catch(showError);
  });
}

const skippedNote = (n: number) => (n ? ` (사진이 아닌 파일 ${n}개는 건너뜀)` : '');

/** 서재에 놓았을 때: 폴더는 책으로, 폴더 없는 사진은 책 이름을 물어본다 */
export async function dropOnLibrary(qc: QueryClient, groups: DropGroup<File>[]) {
  const ui = useUi.getState();
  const folders = groups.filter((g) => g.folderName !== null);
  const loose = groups.find((g) => g.folderName === null);
  let lastBookId: string | null = null;
  for (const g of folders) {
    if (g.files.length === 0 && !g.side?.length) {
      ui.toast(`'${g.folderName}' 폴더에 올릴 사진이 없습니다${skippedNote(g.skipped)}`, 'error');
      continue;
    }
    try {
      const { book, created } = await api.createBook({ folderName: g.folderName! });
      enqueueUploads(book.id, g.files);
      lastBookId = book.id;
      ui.toast(`${created ? '새 문헌철' : '이미 있는 문헌철'} '${book.title}'에 도판 ${g.files.length}장을 접수합니다${skippedNote(g.skipped)}`);
      void attachSide(book.id, g.side);
    } catch (err) {
      showError(err);
    }
  }
  void qc.invalidateQueries({ queryKey: ['books'] });
  if (loose && (loose.files.length || loose.side?.length)) {
    const d = await earliestCapture(loose.files);
    ui.setLoose({ files: loose.files, side: loose.side, skipped: loose.skipped, suggestion: `${ymOf(d ?? new Date())} 답사` });
  } else if (loose?.skipped) {
    ui.toast(`올릴 사진이 없습니다${skippedNote(loose.skipped)}`, 'error');
  }
  // 테이블로 돌아가 방금 놓은 프로젝트를 옆 패널에 띄운다 (사진 더미가 쏟아지고 스캔이 시작되는 모습)
  if (lastBookId) {
    useTableSelection.getState().select(lastBookId);
    go({ name: 'library' });
  }
}

/** 서재에서 물어본 이름으로 책을 만들고 올리기 */
export async function createBookForLoose(qc: QueryClient, name: string) {
  const ui = useUi.getState();
  const loose = ui.loose;
  if (!loose) return;
  const { book, created } = await api.createBook({ folderName: name });
  enqueueUploads(book.id, loose.files);
  ui.setLoose(null);
  ui.toast(`${created ? '새 문헌철' : '이미 있는 문헌철'} '${book.title}'에 도판 ${loose.files.length}장을 접수합니다${skippedNote(loose.skipped)}`);
  void attachSide(book.id, loose.side);
  void qc.invalidateQueries({ queryKey: ['books'] });
  useTableSelection.getState().select(book.id);
  go({ name: 'library' });
}

/** 책 안에 놓았을 때: 폴더 구분 없이 모두 이 책에 (묻지 않음) */
export function dropOnBook(bookId: string, groups: DropGroup<File>[]) {
  const files = groups.flatMap((g) => g.files);
  const side = groups.flatMap((g) => g.side ?? []);
  const skipped = groups.reduce((n, g) => n + g.skipped, 0);
  if (side.length) void attachSide(bookId, side);
  if (!files.length) {
    if (side.length) return;
    useUi.getState().toast(`올릴 사진이 없습니다${skippedNote(skipped)}`, 'error');
    return;
  }
  enqueueUploads(bookId, files);
  useUi.getState().toast(`사진 ${files.length}장을 올립니다${skippedNote(skipped)}`);
}

/** 파일 고르기 창에서 고른 파일 → 묶음 (폴더를 고른 경우 맨 위 폴더 이름으로) */
export function groupsFromPicked(list: FileList | File[]): DropGroup<File>[] {
  const byFolder = new Map<string | null, DropGroup<File>>();
  for (const f of Array.from(list)) {
    const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath ?? '';
    const parts = rel.split('/');
    if (parts.some((p) => p.startsWith('.'))) continue;
    const folder = parts.length > 1 ? parts[0]! : null;
    const g = byFolder.get(folder) ?? { folderName: folder, files: [], skipped: 0 };
    byFolder.set(folder, g);
    if (isSideFile(f.name)) (g.side ??= []).push(f);
    else if (isUploadCandidate(f.name)) g.files.push(f);
    else g.skipped++;
  }
  for (const g of byFolder.values()) g.files.sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));
  return [...byFolder.values()];
}
