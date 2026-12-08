/**
 * 8단계: 시연용 저장·되돌리기.
 *
 *   data/demo-snapshot/            ← demo:save 가 만드는 저장본
 *     archive.sqlite  images/  thumbs/  audio/  vocabulary.json  manifest.json
 *   data/demo-snapshot/before-reset/ ← 되돌리기 직전 상태 (잘못 눌렀을 때 demo:undo 로 되살림)
 *
 * 데이터베이스는 파일을 바꿔 끼우지 않고, 열려 있는 연결 그대로 한 묶음(transaction) 안에서
 * 표 내용을 저장본 것으로 갈아 끼운다 → 서버를 끄지 않아도 되고, 중간에 실패하면 하나도 바뀌지 않는다.
 * (분석 대기열을 먼저 멈추는 일은 이 파일을 부르는 쪽에서 한다: routes/demo.ts)
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { type Db, migrate } from '../db/db';

export const SNAPSHOT_DIR = 'demo-snapshot';
export const BEFORE_RESET_DIR = 'before-reset';
const DB_FILE = 'archive.sqlite';
const VOCAB_FILE = 'vocabulary.json';
const MANIFEST = 'manifest.json';
/** 9단계: 음성 메모(audio/)도 함께 저장·되돌린다 (서지·분류 색인·교정 내역은 데이터베이스 표라 자동 포함) */
const FILE_DIRS = ['images', 'thumbs', 'audio'] as const;
/** 검색 색인 표는 사진 표를 넣을 때 자동으로 채워지므로 따로 옮긴다 */
const FTS = 'photos_fts';
/** 사진 표를 넣을 때 자동으로 채워지는 표 — 한꺼번에 옮기지 않고 끝에 저장본 그대로 다시 채운다 */
const AUTO_FILLED = new Set(['photo_tags']);

export interface SnapshotInfo {
  savedAt: string;
  records: number;
  photos: number;
  /** 저장할 때 아직 분석이 안 끝났던 사진 수 (되돌리면 다시 분석된다) */
  pending: number;
  schema: number;
}

export const snapshotPath = (dataDir: string, ...rest: string[]) => path.join(dataDir, SNAPSHOT_DIR, ...rest);

function readInfo(dir: string): SnapshotInfo | null {
  try {
    if (!fs.existsSync(path.join(dir, DB_FILE))) return null;
    const m = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST), 'utf8')) as SnapshotInfo;
    return typeof m.savedAt === 'string' ? m : null;
  } catch {
    return null;
  }
}

/** 저장본이 있으면 그 정보 (없으면 null → 화면의 RESET DEMO 버튼을 숨긴다) */
export const snapshotInfo = (dataDir: string) => readInfo(snapshotPath(dataDir));
/** 되돌리기 직전 상태가 남아 있는지 */
export const beforeResetInfo = (dataDir: string) => readInfo(snapshotPath(dataDir, BEFORE_RESET_DIR));

const count = (db: Db, sql: string) => Number((db.prepare(sql).get() as { n: number }).n);

/** 지금 상태를 dir 에 통째로 담는다 (dir 은 비어 있어야 함) */
function capture(db: Db, dataDir: string, dir: string, move: boolean): SnapshotInfo {
  fs.mkdirSync(dir, { recursive: true });
  // 쓰는 중인 내용(WAL)까지 합쳐 한 파일로 — 서버가 켜져 있어도 안전하다
  db.prepare('VACUUM INTO ?').run(path.join(dir, DB_FILE));
  for (const sub of FILE_DIRS) {
    const from = path.join(dataDir, sub);
    if (!fs.existsSync(from)) continue;
    if (move) fs.renameSync(from, path.join(dir, sub));
    else fs.cpSync(from, path.join(dir, sub), { recursive: true });
  }
  const vocab = path.join(dataDir, VOCAB_FILE);
  if (fs.existsSync(vocab)) fs.copyFileSync(vocab, path.join(dir, VOCAB_FILE));
  const info: SnapshotInfo = {
    savedAt: new Date().toISOString(),
    records: count(db, 'SELECT count(*) AS n FROM books'),
    photos: count(db, 'SELECT count(*) AS n FROM archive_photos'),
    pending: count(db, "SELECT count(*) AS n FROM archive_photos WHERE analysis_status IN ('pending','processing')"),
    schema: count(db, 'SELECT user_version AS n FROM pragma_user_version'),
  };
  fs.writeFileSync(path.join(dir, MANIFEST), JSON.stringify(info, null, 2));
  return info;
}

/** npm run demo:save — 지금 서재를 시연 시작 상태로 저장한다 (되돌리기 직전 상태는 그대로 둔다) */
export function saveSnapshot(db: Db, dataDir: string): SnapshotInfo {
  const root = snapshotPath(dataDir);
  const tmp = path.join(root, '.saving');
  fs.rmSync(tmp, { recursive: true, force: true });
  const info = capture(db, dataDir, tmp, false);
  // 다 만든 뒤에 예전 저장본과 바꾼다 (중간에 실패해도 예전 저장본은 남는다)
  for (const name of [DB_FILE, VOCAB_FILE, MANIFEST, ...FILE_DIRS]) fs.rmSync(path.join(root, name), { recursive: true, force: true });
  for (const name of fs.readdirSync(tmp)) fs.renameSync(path.join(tmp, name), path.join(root, name));
  fs.rmSync(tmp, { recursive: true, force: true });
  return info;
}

/**
 * 열려 있는 db 의 내용을 저장본 파일의 내용으로 갈아 끼운다 (한 묶음: 실패하면 그대로).
 * 앱이 바뀌어 저장본의 설계도가 예전 것이면, 복사본에 새 설계도를 먼저 적용해서 맞춘다.
 */
export function restoreDatabase(db: Db, snapshotDb: string, workDir: string): void {
  const copy = path.join(workDir, `.restore-${process.pid}.sqlite`);
  fs.copyFileSync(snapshotDb, copy);
  try {
    const snap = new DatabaseSync(copy);
    try {
      migrate(snap);
    } finally {
      snap.close();
    }
    db.prepare("ATTACH DATABASE ? AS snap").run(copy);
    try {
      const tables = (
        db.prepare("SELECT name FROM snap.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE ? ORDER BY name").all(`${FTS}%`) as Array<{ name: string }>
      ).map((t) => t.name);
      // 사진 표를 넣을 때 책 이름을 색인에 적으므로 책 → 사진 → 나머지 순서
      const order = ['books', 'archive_photos'];
      tables.sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
      const q = (n: string) => `"${n.replaceAll('"', '""')}"`;
      db.exec('PRAGMA foreign_keys = OFF'); // 묶음 밖에서만 바꿀 수 있다
      try {
        db.exec('BEGIN IMMEDIATE');
        try {
          for (const t of [...tables].reverse()) db.exec(`DELETE FROM main.${q(t)}`);
          for (const t of tables) if (!AUTO_FILLED.has(t)) db.exec(`INSERT INTO main.${q(t)} SELECT * FROM snap.${q(t)}`);
          // 자동으로 채워진 태그·색인 대신 저장본 그대로
          db.exec('DELETE FROM main.photo_tags; INSERT INTO main.photo_tags SELECT * FROM snap.photo_tags');
          db.exec(`DELETE FROM main.${FTS}; INSERT INTO main.${FTS} (rowid, title, description, ocr_text, tags, extra_tags, book_title) SELECT rowid, title, description, ocr_text, tags, extra_tags, book_title FROM snap.${FTS}`);
          const broken = db.prepare('PRAGMA main.foreign_key_check').all();
          if (broken.length) throw new Error(`저장본 안의 연결이 맞지 않습니다 (${broken.length}곳)`);
          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
      } finally {
        db.exec('PRAGMA foreign_keys = ON');
      }
    } finally {
      db.exec('DETACH DATABASE snap');
    }
  } finally {
    fs.rmSync(copy, { force: true });
  }
}

export interface ResetResult {
  restored: SnapshotInfo;
  /** 되돌리기 직전 상태 (demo:undo 로 되살릴 수 있다) */
  backup: SnapshotInfo;
}

/**
 * 저장본으로 되돌린다: 지금 상태를 before-reset 에 옮겨 두고 → 사진 파일 → 데이터베이스 순서.
 * 데이터베이스에서 실패하면 사진 파일도 원래대로 돌려놓는다.
 * 분석 대기열은 부르기 전에 멈춰 두어야 한다.
 */
export function resetFromSnapshot(db: Db, dataDir: string, opts: { undo?: boolean } = {}): ResetResult {
  const root = snapshotPath(dataDir);
  let source = root;
  if (opts.undo) {
    // 되살리기: before-reset 자리를 새 백업에 내줘야 하므로 먼저 옆으로 옮긴다
    if (!beforeResetInfo(dataDir)) throw new Error('되살릴 이전 상태가 없습니다');
    source = path.join(root, '.undo-source');
    fs.rmSync(source, { recursive: true, force: true });
    fs.renameSync(path.join(root, BEFORE_RESET_DIR), source);
  }
  const restored = readInfo(source);
  if (!restored) throw new Error('시연 저장본이 없습니다 — 먼저 npm run demo:save');

  const backupDir = path.join(root, BEFORE_RESET_DIR);
  const staging = path.join(root, '.before-reset-new');
  fs.rmSync(staging, { recursive: true, force: true });
  // 1) 지금 상태를 옆으로 (사진 폴더는 복사 대신 옮기기 → 빠르다)
  const backup = capture(db, dataDir, staging, true);
  const putBack = () => {
    for (const sub of FILE_DIRS) {
      fs.rmSync(path.join(dataDir, sub), { recursive: true, force: true });
      if (fs.existsSync(path.join(staging, sub))) fs.renameSync(path.join(staging, sub), path.join(dataDir, sub));
      else fs.mkdirSync(path.join(dataDir, sub), { recursive: true });
    }
    if (fs.existsSync(path.join(staging, VOCAB_FILE))) fs.copyFileSync(path.join(staging, VOCAB_FILE), path.join(dataDir, VOCAB_FILE));
  };
  try {
    // 2) 저장본의 사진·단어장
    for (const sub of FILE_DIRS) {
      const from = path.join(source, sub);
      if (fs.existsSync(from)) fs.cpSync(from, path.join(dataDir, sub), { recursive: true });
      else fs.mkdirSync(path.join(dataDir, sub), { recursive: true });
    }
    if (fs.existsSync(path.join(source, VOCAB_FILE))) fs.copyFileSync(path.join(source, VOCAB_FILE), path.join(dataDir, VOCAB_FILE));
    // 3) 데이터베이스
    restoreDatabase(db, path.join(source, DB_FILE), path.join(dataDir, 'tmp'));
  } catch (err) {
    putBack();
    fs.rmSync(staging, { recursive: true, force: true });
    if (opts.undo) fs.renameSync(source, backupDir);
    throw err;
  }
  // 4) 직전 상태를 before-reset 자리에
  fs.rmSync(backupDir, { recursive: true, force: true });
  fs.renameSync(staging, backupDir);
  if (opts.undo) fs.rmSync(source, { recursive: true, force: true });
  return { restored, backup };
}
