/**
 * 15단계: [AirDrop 받기] — 스위치를 켠 뒤 받은 폴더(기본 ~/Downloads)에 새로 떨어진 사진·글 메모를 찾아 화면 3열로 보낸다.
 * 맥은 AirDrop 으로 받은 파일을 '다운로드' 폴더에 둔다. 폴더를 지켜보다가(fs.watch + 1.5초마다 훑기)
 * 크기가 두 번 연속 같아지면(다 받아졌으면) 하나씩 알린다. 켜기 전에 있던 파일은 건드리지 않는다.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type DropKind = 'image' | 'text';

export interface DropFile {
  id: string;
  name: string;
  kind: DropKind;
  size: number;
  path: string;
}

const IMAGE = /\.(jpe?g|png|webp|heic|heif|dng|tiff?|gif|avif)$/i;
const TEXT = /\.(txt|md)$/i;
/** 받는 중인 임시 파일 */
const PARTIAL = /\.(download|crdownload|part|partial|tmp)$/i;

export function dropKind(name: string): DropKind | null {
  if (name.startsWith('.') || PARTIAL.test(name)) return null;
  if (IMAGE.test(name)) return 'image';
  if (TEXT.test(name)) return 'text';
  return null;
}

export interface WatchOptions {
  dir: string;
  onFile: (f: DropFile) => void;
  pollMs?: number;
  /** 지금 시각 (시험용) */
  now?: () => number;
}

export class DropWatcher {
  readonly dir: string;
  private readonly onFile: (f: DropFile) => void;
  private readonly pollMs: number;
  private readonly now: () => number;
  private timer: ReturnType<typeof setInterval> | null = null;
  private watcher: fs.FSWatcher | null = null;
  private since = 0;
  /** 켤 때 이미 있던 파일 + 이미 알린 파일 */
  private known = new Set<string>();
  /** 받는 중: 이름 → 지난번에 본 크기 */
  private growing = new Map<string, number>();
  private delivered = new Map<string, DropFile>();
  private scanning = false;

  constructor(o: WatchOptions) {
    this.dir = o.dir;
    this.onFile = o.onFile;
    this.pollMs = o.pollMs ?? 1500;
    this.now = o.now ?? Date.now;
  }

  get on(): boolean {
    return this.since > 0;
  }

  get startedAt(): number | null {
    return this.since || null;
  }

  /** 켜기. 폴더가 없으면 오류 */
  start(): void {
    if (this.on) return;
    const st = fs.statSync(this.dir, { throwIfNoEntry: false });
    if (!st?.isDirectory()) throw new Error(`받을 폴더가 없습니다: ${this.dir}`);
    this.since = this.now();
    this.known = new Set(this.list());
    this.growing.clear();
    try {
      this.watcher = fs.watch(this.dir, () => void this.scan());
      this.watcher.on('error', () => undefined);
    } catch {
      this.watcher = null; // 지켜보기가 안 되는 곳이면 훑기만
    }
    if (this.pollMs > 0) this.timer = setInterval(() => void this.scan(), this.pollMs);
  }

  stop(): void {
    this.since = 0;
    this.watcher?.close();
    this.watcher = null;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.growing.clear();
  }

  /** 알린 파일 (화면이 가져갈 때) */
  get(id: string): DropFile | null {
    return this.delivered.get(id) ?? null;
  }

  private list(): string[] {
    try {
      return fs.readdirSync(this.dir);
    } catch {
      return [];
    }
  }

  /** 한 번 훑기 — 새로 생겨 크기가 멈춘 파일을 알린다 (시험에서는 직접 부른다) */
  async scan(): Promise<DropFile[]> {
    if (!this.on || this.scanning) return [];
    this.scanning = true;
    const out: DropFile[] = [];
    try {
      for (const name of this.list()) {
        if (this.known.has(name)) continue;
        const kind = dropKind(name);
        if (!kind) continue;
        const full = path.join(this.dir, name);
        const st = await fs.promises.stat(full).catch(() => null);
        if (!st?.isFile() || st.size === 0) continue;
        const before = this.growing.get(name);
        this.growing.set(name, st.size);
        if (before !== st.size) continue; // 처음 봤거나 아직 받는 중 → 다음 훑기에서 다시
        this.growing.delete(name);
        this.known.add(name);
        const f: DropFile = { id: randomUUID(), name, kind, size: st.size, path: full };
        this.delivered.set(f.id, f);
        if (this.delivered.size > 500) this.delivered.delete(this.delivered.keys().next().value!);
        out.push(f);
        this.onFile(f);
      }
    } finally {
      this.scanning = false;
    }
    return out;
  }
}
