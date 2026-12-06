/** 놓은(또는 고른) 사진을 어디에 넣을지 정한다 */
import type { QueryClient } from '@tanstack/react-query';
import { api } from './api';
import type { DropGroup } from './folder-drop';
import { isUploadCandidate } from './folder-drop';
import { ymOf } from './format';
import { go } from './router';
import { showError, useUi } from './store';
import { useTableSelection } from './table-store';
import { earliestCapture, enqueueUploads } from './uploads';

const skippedNote = (n: number) => (n ? ` (사진이 아닌 파일 ${n}개는 건너뜀)` : '');

/** 서재에 놓았을 때: 폴더는 책으로, 폴더 없는 사진은 책 이름을 물어본다 */
export async function dropOnLibrary(qc: QueryClient, groups: DropGroup<File>[]) {
  const ui = useUi.getState();
  const folders = groups.filter((g) => g.folderName !== null);
  const loose = groups.find((g) => g.folderName === null);
  let lastBookId: string | null = null;
  for (const g of folders) {
    if (g.files.length === 0) {
      ui.toast(`'${g.folderName}' 폴더에 올릴 사진이 없습니다${skippedNote(g.skipped)}`, 'error');
      continue;
    }
    try {
      const { book, created } = await api.createBook({ folderName: g.folderName! });
      enqueueUploads(book.id, g.files);
      lastBookId = book.id;
      ui.toast(`${created ? '새 프로젝트' : '이미 있는 프로젝트'} '${book.title}'에 사진 ${g.files.length}장을 올립니다${skippedNote(g.skipped)}`);
    } catch (err) {
      showError(err);
    }
  }
  void qc.invalidateQueries({ queryKey: ['books'] });
  if (loose && loose.files.length) {
    const d = await earliestCapture(loose.files);
    ui.setLoose({ files: loose.files, skipped: loose.skipped, suggestion: `${ymOf(d ?? new Date())} 답사` });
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
  ui.toast(`${created ? '새 프로젝트' : '이미 있는 프로젝트'} '${book.title}'에 사진 ${loose.files.length}장을 올립니다${skippedNote(loose.skipped)}`);
  void qc.invalidateQueries({ queryKey: ['books'] });
  useTableSelection.getState().select(book.id);
  go({ name: 'library' });
}

/** 책 안에 놓았을 때: 폴더 구분 없이 모두 이 책에 (묻지 않음) */
export function dropOnBook(bookId: string, groups: DropGroup<File>[]) {
  const files = groups.flatMap((g) => g.files);
  const skipped = groups.reduce((n, g) => n + g.skipped, 0);
  if (!files.length) {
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
    if (isUploadCandidate(f.name)) g.files.push(f);
    else g.skipped++;
  }
  for (const g of byFolder.values()) g.files.sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));
  return [...byFolder.values()];
}
