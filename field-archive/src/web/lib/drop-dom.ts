import type { EntryLike } from './folder-drop';

/** DataTransfer 에서 항목 꺼내기 (drop 이벤트 안에서 바로 부를 것) */
export function entriesFromDataTransfer(dt: DataTransfer): { entries: EntryLike<File>[]; files: File[] } {
  const entries: EntryLike<File>[] = [];
  for (const item of Array.from(dt.items ?? [])) {
    if (item.kind !== 'file') continue;
    const entry = item.webkitGetAsEntry?.();
    if (entry) entries.push(entry as unknown as EntryLike<File>);
  }
  return { entries, files: Array.from(dt.files ?? []) };
}
