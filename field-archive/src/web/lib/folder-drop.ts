/**
 * 끌어다 놓은 것 읽기 — 폴더는 하위 폴더까지 모두 열어서 파일을 모은다.
 *  - 폴더 하나 = 책 한 권 (폴더 이름이 책 이름)
 *  - 폴더 없이 놓은 사진들은 한 묶음 (folderName = null)
 * 브라우저 전용 타입에 기대지 않게 최소한의 모양만 정의한다 (시험에서 가짜로 흉내 내기 쉽게).
 */

export interface EntryLike<F> {
  name: string;
  isFile: boolean;
  isDirectory: boolean;
  file?: (ok: (f: F) => void, fail: (e: unknown) => void) => void;
  createReader?: () => { readEntries: (ok: (entries: EntryLike<F>[]) => void, fail: (e: unknown) => void) => void };
}

export interface DropGroup<F> {
  folderName: string | null;
  files: F[];
  /** 사진이 아니라서 건너뛴 파일 수 (숨김 파일 제외) */
  skipped: number;
  /** 함께 놓은 글 메모(.txt·.md) — 있을 때만 */
  side?: F[];
}

/** 12단계: 함께 넣는 글 메모만 (음성은 접수 화면에서 맥북 마이크로 바로 녹음) */
export const SIDE_FILE = /\.(txt|md)$/i;
export const isSideFile = (name: string) => !isHidden(name) && SIDE_FILE.test(name);

/** 사진이 아닌 게 확실한 파일 (영상·보조 파일) — 올리지 않고 건너뛴다 */
const NOT_PHOTO = /\.(mov|mp4|m4v|avi|mkv|webm|3gp|aae|xmp|json|txt|pdf|zip|thm|lrv|m4a|mp3|wav|aac|ogg)$/i;

export function isHidden(name: string): boolean {
  return name.startsWith('.') || name === 'Thumbs.db' || name === 'desktop.ini';
}

export function isUploadCandidate(name: string): boolean {
  return !isHidden(name) && !NOT_PHOTO.test(name);
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'ko', { numeric: true });

function readAllEntries<F>(dir: EntryLike<F>): Promise<EntryLike<F>[]> {
  const reader = dir.createReader!();
  const out: EntryLike<F>[] = [];
  return new Promise((resolve, reject) => {
    // readEntries 는 한 번에 최대 100개씩만 주므로 빈 목록이 올 때까지 반복
    const next = () =>
      reader.readEntries((batch) => {
        if (batch.length === 0) return resolve(out);
        out.push(...batch);
        next();
      }, reject);
    next();
  });
}

const fileOf = <F>(e: EntryLike<F>) => new Promise<F>((resolve, reject) => e.file!(resolve, reject));

/** 폴더 속 파일을 하위 폴더까지 모은다 (이름 순) */
export async function walkEntry<F extends { name: string }>(entry: EntryLike<F>): Promise<{ files: F[]; skipped: number; side?: F[] }> {
  const files: F[] = [];
  const side: F[] = [];
  let skipped = 0;
  const visit = async (e: EntryLike<F>) => {
    if (isHidden(e.name)) return;
    if (e.isDirectory) {
      for (const child of (await readAllEntries(e)).sort(byName)) await visit(child);
    } else if (e.isFile) {
      if (isSideFile(e.name)) {
        side.push(await fileOf(e));
        return;
      }
      if (!isUploadCandidate(e.name)) {
        skipped++;
        return;
      }
      files.push(await fileOf(e));
    }
  };
  await visit(entry);
  return side.length ? { files, skipped, side } : { files, skipped };
}

/**
 * 놓은 항목들을 책 단위 묶음으로 나눈다.
 * entries 는 drop 이벤트 안에서 곧바로(기다리기 전에) 꺼내 둬야 한다 — 브라우저가 이벤트가 끝나면 비워 버린다.
 */
export async function groupDropped<F extends { name: string }>(entries: EntryLike<F>[], fallbackFiles: F[] = []): Promise<DropGroup<F>[]> {
  const groups: DropGroup<F>[] = [];
  const loose: DropGroup<F> = { folderName: null, files: [], skipped: 0 };
  if (entries.length === 0) {
    for (const f of fallbackFiles) {
      if (isSideFile(f.name)) (loose.side ??= []).push(f);
      else if (isUploadCandidate(f.name)) loose.files.push(f);
      else if (!isHidden(f.name)) loose.skipped++;
    }
  }
  for (const e of entries) {
    if (e.isDirectory) {
      const r = await walkEntry(e);
      groups.push({ folderName: e.name, ...r });
    } else {
      const r = await walkEntry(e);
      loose.files.push(...r.files);
      loose.skipped += r.skipped;
      if (r.side) (loose.side ??= []).push(...r.side);
    }
  }
  if (loose.files.length || loose.skipped || loose.side?.length) groups.push(loose);
  return groups;
}
