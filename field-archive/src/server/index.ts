/**
 * npm start — 답사 서재 실행
 * 데이터 폴더 준비 → 단어장·데이터베이스 열기 → 분석 대기열 시작 → 웹 서버 → 브라우저 열기
 * Ctrl+C 로 끄면 분석 중이던 사진은 대기로 돌려 두고 안전하게 닫는다.
 */
import { spawn } from 'node:child_process';
import { analyzeOptionsFrom, createProvider, engineInfo } from './ai';
import { trainingSystemText } from './archivist/training';
import { buildApp } from './app';
import { ConfigError, loadConfig } from './config';
import { ensureDataDir } from './data-dir';
import { maskKey } from './env-file';
import { openDb } from './db/db';
import { EventBus } from './events/bus';
import { AnalysisQueue } from './queue/worker';
import { VocabularyStore } from './vocab/vocabulary';

async function main() {
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    console.error(err instanceof ConfigError ? err.message : err);
    process.exit(1);
  }
  ensureDataDir(config.dataDir);
  const db = openDb(config.dataDir);
  const vocabStore = new VocabularyStore(config.dataDir);
  const provider = createProvider(config);
  const bus = new EventBus();
  const queue = new AnalysisQueue({
    db,
    dataDir: config.dataDir,
    vocab: () => vocabStore.vocabulary,
    provider,
    analyzeOptions: { ...analyzeOptionsFrom(config), extraSystem: () => trainingSystemText(db, 'photo') },
    pairingWindowSec: config.pairingWindowSec,
    concurrency: config.analyzeConcurrency,
  });

  const app = await buildApp({ config, db, vocabStore, provider, queue, bus });
  const url = `http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}`;
  try {
    await app.listen({ host: config.host, port: config.port });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE') {
      console.error(`\n✘ ${config.port}번 포트를 이미 쓰고 있습니다. 답사 서재가 이미 켜져 있는지 확인하거나 .env 의 PORT 를 바꿔 주세요.\n`);
      process.exit(1);
    }
    throw err;
  }
  const engine = engineInfo(config);
  console.log(`\n📚 ARCHIVIST · 건축답사 마이크로필름 서고가 켜졌습니다 → ${url}\n   끄려면 이 창에서 Ctrl+C`);
  console.log(`   ${engine.label} (사진 긴 변 ${config.gemini.maxPx}px · 사진·음성이 Google 로 전송됨)`);
  console.log(`   Gemini 키: ${engine.hasKey ? `있음 (${maskKey(config.gemini.apiKey)})` : '없음 — 화면 아래 [키 설정] 에서 넣거나, 새 터미널 창에서 npm run keys'}`);
  console.log(`   카카오 지도 키: ${config.kakao.jsKey ? `있음 (${maskKey(config.kakao.jsKey)})` : '없음 — 화면 아래 [키 설정] 에서 넣어 주세요'}\n`);

  queue.start();
  if (config.ai.warmupOnStart && engine.hasKey) {
    provider.warmup().then(
      (ms) => console.log(`   AI 준비 완료 (${(ms / 1000).toFixed(1)}초)`),
      (err: Error) => console.log(`   AI 준비 실패: ${err.message} — 화면 위쪽 배지에서 상태를 확인하세요`),
    );
  }
  if (process.platform === 'darwin' && !process.env.NO_OPEN) spawn('open', [url], { stdio: 'ignore', detached: true }).unref();

  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    console.log('\n닫는 중… (분석 중이던 사진은 대기로 돌립니다)');
    await queue.stop();
    await app.close();
    db.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('예상치 못한 오류:', err);
  process.exit(1);
});
