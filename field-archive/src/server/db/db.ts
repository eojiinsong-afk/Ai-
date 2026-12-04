/**
 * 데이터베이스 열기 — Node 에 들어 있는 SQLite 를 쓴다 (추가 설치 없음).
 * 설계도(migrations/*.sql)를 번호 순서대로 한 번씩만 적용해, 나중에 설계가 바뀌어도 기존 데이터를 지킨다.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';

export type Db = DatabaseSyncType;

export const DB_FILENAME = 'archive.sqlite';
const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

/** Node 22 가 내장 SQLite 에 붙이는 '실험 기능' 경고 한 줄은 숨긴다 (다른 경고는 그대로) */
function loadSqlite(): typeof import('node:sqlite') {
  const original = process.emitWarning;
  process.emitWarning = function (warning: string | Error, ...rest: unknown[]) {
    const text = typeof warning === 'string' ? warning : warning?.message;
    if (text?.includes('SQLite is an experimental feature')) return;
    return (original as (...a: unknown[]) => void).call(process, warning, ...rest);
  } as typeof process.emitWarning;
  try {
    return createRequire(import.meta.url)('node:sqlite');
  } finally {
    process.emitWarning = original;
  }
}

const { DatabaseSync } = loadSqlite();

export function listMigrations(): Array<{ version: number; file: string }> {
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d{3}_.+\.sql$/.test(f))
    .sort()
    .map((f) => ({ version: Number(f.slice(0, 3)), file: path.join(MIGRATIONS_DIR, f) }));
}

export function migrate(db: Db): number {
  const current = Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
  let version = current;
  for (const m of listMigrations()) {
    if (m.version <= current) continue;
    const sql = fs.readFileSync(m.file, 'utf8');
    db.exec('BEGIN');
    try {
      db.exec(sql);
      db.exec(`PRAGMA user_version = ${m.version}`);
      db.exec('COMMIT');
      version = m.version;
    } catch (err) {
      db.exec('ROLLBACK');
      throw new Error(`데이터베이스 설계도 ${path.basename(m.file)} 적용 실패: ${(err as Error).message}`);
    }
  }
  return version;
}

/** dataDir/archive.sqlite 를 연다 (없으면 만든다). ':memory:' 는 시험용. */
export function openDb(dataDirOrMemory: string): Db {
  const file = dataDirOrMemory === ':memory:' ? ':memory:' : path.join(dataDirOrMemory, DB_FILENAME);
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file, { enableForeignKeyConstraints: true });
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = NORMAL');
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec('PRAGMA foreign_keys = ON');
  migrate(db);
  return db;
}

/** 여러 작업을 한 묶음으로: 중간에 실패하면 모두 되돌린다 */
export function transaction<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export const nowIso = () => new Date().toISOString();
