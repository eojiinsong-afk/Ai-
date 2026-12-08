/** 놓은(또는 고른) 사진을 어디에 넣을지 정한다 */
import type { QueryClient } from '@tanstack/react-query';
import { api } from './api';
import type { DropGroup } from './folder-drop';
import { isSideFile, isUploadCandidate } from './folder-drop';
import { go } from './router';
import { showError, useUi } from './store';
import { useIntake } from './intake-store';
import { enqueueUploads, useUploads } from './uploads';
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

/** 사진 올리기가 끝나면 통합 분석(청구기호·서지)을 시작한다 */
export function analyzeAfterUploads(bookId: string) {
  afterUploads(bookId, () => {
    useCatalog.getState().setRunning(bookId, true);
    api.startDossier(bookId).catch(showError);
  });
}

/**
 * 함께 놓은 글 메모(.txt · .md)를 문헌철에 붙이고, 사진 올리기가 끝나면 통합 분석(청구기호·서지)을 시작한다.
 * 메모가 없으면 아무것도 하지 않는다 (사진만 놓았을 때는 예전처럼 사진 분석만).
 */
export async function attachSide(bookId: string, side: File[] | undefined) {
  if (!side?.length) return;
  const ui = useUi.getState();
  const memos = side;
  try {
    const text = (await Promise.all(memos.map((f) => f.text()))).join('\n').trim();
    if (text) await api.setMemo(bookId, text);
    ui.toast(`글 메모 ${memos.length}개 접수 — 사진이 다 올라가면 통합 분석을 시작합니다`);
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
  // 폴더 없이 놓은 사진·메모는 접수 화면으로 (제목·녹음·좌표를 더해 한 번에 접수)
  if (loose && (loose.files.length || loose.side?.length)) {
    const n = useIntake.getState().add(loose.files);
    if (loose.side?.length) {
      const texts = await Promise.all(loose.side.map((f) => f.text()));
      useIntake.getState().setMemo((m) => [m, ...texts].filter((x) => x.trim()).join('\n\n'));
    }
    ui.toast(`접수 화면에 도판 ${n}장${loose.side?.length ? ` · 메모 ${loose.side.length}개` : ''}를 올려 두었습니다${skippedNote(loose.skipped)}`);
    go({ name: 'intake' });
    return;
  } else if (loose?.skipped) {
    ui.toast(`올릴 사진이 없습니다${skippedNote(loose.skipped)}`, 'error');
  }
  // 방금 만든 문헌철을 연다 (사진이 올라가고 분석이 시작되는 모습)
  if (lastBookId) go({ name: 'book', id: lastBookId });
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
