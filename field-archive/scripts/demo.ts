/**
 * 시연용 저장·되돌리기
 *   npm run demo:save    지금 서재를 '시연 시작 상태'로 저장 (data/demo-snapshot/)
 *   npm run demo:reset   저장해 둔 상태로 되돌리기 (직전 상태는 data/demo-snapshot/before-reset/ 에 남김)
 *   npm run demo:undo    방금 되돌린 것을 취소 (before-reset 으로 되살리기)
 *
 * 답사 서재가 켜져 있으면 서버에게 부탁한다 (분석 중인 사진을 안전하게 멈춘 뒤 되돌림).
 * 꺼져 있으면 data 폴더에서 바로 처리한다.
 */
import { ConfigError, loadConfig } from '../src/server/config';
import { ensureDataDir } from '../src/server/data-dir';
import { openDb } from '../src/server/db/db';
import { resetFromSnapshot, saveSnapshot, type SnapshotInfo } from '../src/server/demo/snapshot';

const cmd = process.argv[2];
if (cmd !== 'save' && cmd !== 'reset' && cmd !== 'undo') {
  console.error('사용법: npm run demo:save | demo:reset | demo:undo');
  process.exit(1);
}

const describe = (i: SnapshotInfo) =>
  `레코드 ${i.records}개 · 사진 ${i.photos}장${i.pending ? ` (분석 대기 ${i.pending}장)` : ''} · ${new Date(i.savedAt).toLocaleString('ko-KR')}`;

async function viaServer(base: string): Promise<boolean> {
  try {
    const ping = await fetch(`${base}/api/demo`, { signal: AbortSignal.timeout(1500) });
    if (!ping.ok) return false;
  } catch {
    return false; // 꺼져 있음
  }
  console.log('답사 서재가 켜져 있어서 서버에게 맡깁니다…');
  const res = await fetch(`${base}/api/demo/${cmd === 'save' ? 'save' : 'reset'}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(cmd === 'undo' ? { undo: true } : {}),
  });
  const body = (await res.json()) as { error?: string; snapshot?: SnapshotInfo; restored?: SnapshotInfo; stoppedAnalysis?: string | null };
  if (!res.ok) throw new Error(body.error ?? `서버 오류 (${res.status})`);
  report(body);
  return true;
}

function report(r: { snapshot?: SnapshotInfo; restored?: SnapshotInfo; stoppedAnalysis?: string | null }) {
  if (r.snapshot) console.log(`✔ 시연 상태를 저장했습니다 — ${describe(r.snapshot)}`);
  if (r.restored) {
    if (r.stoppedAnalysis) console.log('  분석 중이던 사진은 멈춰 두었다가 되돌린 뒤 다시 분석합니다.');
    console.log(`✔ ${cmd === 'undo' ? '되돌리기 전 상태로 되살렸습니다' : '시연 시작 상태로 되돌렸습니다'} — ${describe(r.restored)}`);
    console.log('  직전 상태는 data/demo-snapshot/before-reset/ 에 있습니다 (npm run demo:undo 로 되살리기).');
  }
}

async function main() {
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    console.error(err instanceof ConfigError ? err.message : err);
    process.exit(1);
  }
  const host = config.host === '0.0.0.0' ? '127.0.0.1' : config.host;
  if (await viaServer(`http://${host}:${config.port}`)) return;

  ensureDataDir(config.dataDir);
  const db = openDb(config.dataDir);
  try {
    if (cmd === 'save') report({ snapshot: saveSnapshot(db, config.dataDir) });
    else report(resetFromSnapshot(db, config.dataDir, { undo: cmd === 'undo' }));
  } finally {
    db.close();
  }
}

main().catch((err: Error) => {
  console.error(`✘ ${err.message}`);
  process.exit(1);
});
