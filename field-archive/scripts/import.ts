/**
 * npm run import <폴더> [--전시|--건축] [--title 책이름] [--ym 2026.03] [--retry-failed] [--no-analyze]
 * 폴더 하나를 책 한 권으로 들여온다: 책 만들기 → 사진 저장 → 분석 대기열로 한 장씩 분석 → 결과·작품-캡션 짝 보여 주기.
 * 화면이 나오기 전에도 1단계 전체 흐름을 실제 사진으로 확인하기 위한 명령.
 *   --전시 / --건축   책 분야 (기본: 폴더 이름에 '전시·展·exhibition' 이 있으면 전시, 아니면 건축)
 *   --title, --ym     폴더 이름 대신 책 이름·방문 연월 지정
 *   --retry-failed    이 책에서 실패했던 사진을 다시 분석
 *   --no-analyze      저장만 하고 분석은 하지 않음
 * Ctrl+C 로 멈춰도 괜찮다: 분석 중이던 사진은 대기로 돌아가고, 같은 명령을 다시 실행하면 이어서 분석한다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { analyzeOptionsFrom, createProvider } from '../src/server/ai';
import { ERROR_HINT, errorCodeFromStored } from '../src/server/ai/errors';
import { ConfigError, loadConfig } from '../src/server/config';
import { ensureDataDir } from '../src/server/data-dir';
import { openDb } from '../src/server/db/db';
import { bookLabel, createBook, findBook } from '../src/server/db/repo/books';
import { countByStatus, listPhotosInBook } from '../src/server/db/repo/photos';
import { summarizeSkipped, type DetectResult } from '../src/server/images/detect';
import { parseFolderName } from '../src/server/ingest/folder-name';
import { ingestPhoto } from '../src/server/ingest/ingest-photo';
import { listCaptionPairs, repairBook } from '../src/server/pairing/apply';
import { retryFailed } from '../src/server/queue/retry';
import { AnalysisQueue } from '../src/server/queue/worker';
import type { Domain } from '../src/server/vocab/vocabulary';
import { VocabularyStore } from '../src/server/vocab/vocabulary';

function parseArgs(argv: string[]) {
  const out = {
    folder: '',
    category: null as Domain | null,
    title: '',
    ym: '',
    retryFailed: false,
    analyze: true,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--전시' || a === '--exhibition') out.category = '전시';
    else if (a === '--건축' || a === '--architecture') out.category = '건축';
    else if (a === '--title') out.title = argv[++i] ?? '';
    else if (a === '--ym') out.ym = argv[++i] ?? '';
    else if (a === '--retry-failed') out.retryFailed = true;
    else if (a === '--no-analyze') out.analyze = false;
    else if (!out.folder) out.folder = a;
  }
  return out;
}

/** 폴더 안의 파일 (하위 폴더 포함, 숨김 파일 제외, 이름 순) */
function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listFiles(full));
    else if (e.isFile()) out.push(full);
  }
  return out.sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }));
}

const sec = (ms: number) => `${(ms / 1000).toFixed(1)}초`;

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.folder) {
    console.log('\n사용법: npm run import ~/Desktop/202603_경복궁 [--전시]\n');
    process.exitCode = 1;
    return;
  }
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    console.error(err instanceof ConfigError ? err.message : err);
    process.exitCode = 1;
    return;
  }
  const folder = path.resolve(args.folder.replace(/^~(?=$|\/)/, process.env.HOME ?? '~'));
  if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) {
    console.log(`\n✘ 폴더를 찾을 수 없습니다: ${args.folder}\n`);
    process.exitCode = 1;
    return;
  }

  ensureDataDir(config.dataDir);
  const db = openDb(config.dataDir);
  const vocabStore = new VocabularyStore(config.dataDir);

  // 1) 책
  const parsed = parseFolderName(path.basename(folder));
  const title = args.title.trim() || parsed.title;
  const visitYm = args.ym.trim() || parsed.visitYm;
  const category = args.category ?? parsed.category ?? '건축';
  let book = findBook(db, title, visitYm);
  if (book) {
    console.log(`\n책: ${bookLabel(book)} · ${book.category} (이미 있는 책에 이어서 넣습니다)`);
  } else {
    book = createBook(db, { title, visitYm, category });
    console.log(`\n책: ${bookLabel(book)} · ${book.category} (새로 만듦)`);
  }

  // 2) 사진 저장
  const files = listFiles(folder);
  console.log(`사진 저장 중 — 파일 ${files.length}개\n`);
  const skipped: DetectResult[] = [];
  let added = 0;
  let dup = 0;
  for (const [i, file] of files.entries()) {
    const rel = path.relative(folder, file);
    const r = await ingestPhoto({ db, dataDir: config.dataDir, image: config.image }, book.id, fs.readFileSync(file), file);
    const n = `${i + 1}/${files.length}`;
    if (r.status === 'added') {
      added++;
      const warn = r.photo.warnings.length ? `  ! ${r.photo.warnings.map((w) => w.message).join(', ')}` : '';
      console.log(`  ${n} ✔ ${rel} (${sec(r.timingsMs)})${warn}`);
    } else if (r.status === 'duplicate') {
      dup++;
      console.log(`  ${n} = ${rel} — ${r.message}`);
    } else {
      skipped.push({ supported: false, reason: r.reason, category: r.category });
      console.log(`  ${n} – ${rel} — 건너뜀 (${r.reason})`);
    }
  }
  const skipText = summarizeSkipped(skipped);
  console.log(`\n저장: 새 사진 ${added}장${dup ? ` · 이미 있음 ${dup}장` : ''}${skipText ? ` · ${skipText}` : ''}`);

  if (args.retryFailed) {
    const n = retryFailed(db, null, book.id);
    if (n) console.log(`실패했던 사진 ${n}장을 다시 분석합니다`);
  }

  // 3) 분석 대기열
  const status0 = countByStatus(db);
  if (!args.analyze || status0.pending + status0.processing === 0) {
    if (!args.analyze) console.log('분석은 건너뜁니다 (--no-analyze)');
    printResult(db, book.id);
    db.close();
    return;
  }

  const provider = createProvider(config);
  const queue = new AnalysisQueue({
    db,
    dataDir: config.dataDir,
    vocab: () => vocabStore.vocabulary,
    provider,
    analyzeOptions: analyzeOptionsFrom(config),
    pairingWindowSec: config.pairingWindowSec,
  });
  const total = status0.pending + status0.processing;
  console.log(`\nAI 분석 — 대기 ${total}장 · ${provider.model} · 한 장씩 차례로 (Ctrl+C 로 멈춰도 다음에 이어서 분석)`);
  if (config.ai.warmupOnStart) {
    try {
      process.stdout.write('  AI 준비 중… ');
      const ms = await provider.warmup();
      console.log(`${sec(ms)}`);
    } catch (err) {
      console.log(`실패 (${(err as Error).message})`);
    }
  }

  let doneCount = 0;
  queue.on((e) => {
    if (e.type === 'done') {
      doneCount++;
      const p = e.photo;
      console.log(`  ✔ ${p.filename} — ${sec(e.ms)} · ${p.title || '(제목 없음)'} · ${p.tags.join(', ') || '-'}${e.attempts > 1 ? ` (${e.attempts}번 시도)` : ''}`);
    } else if (e.type === 'failed') {
      console.log(`  ✘ ${e.filename} — ${e.error}`);
    } else if (e.type === 'paused') {
      console.log(`\n  ⏸ 분석을 멈췄습니다: ${e.reason}`);
      console.log('    사진은 대기 상태로 남아 있습니다. npm run keys 로 Gemini 키를 넣으면 이어서 분석할 수 있습니다. (Ctrl+C 로 그만둘 수 있음)\n');
    } else if (e.type === 'resumed') {
      console.log('  ▶ Gemini 연결이 돌아와서 이어서 분석합니다');
    } else if (e.type === 'paired') {
      console.log(`    ↔ 작품-캡션 짝 ${e.paired}개 (이번에 ${e.changed}개 바뀜)`);
    }
  });

  let interrupted = false;
  process.once('SIGINT', () => {
    interrupted = true;
    console.log('\n멈추는 중… (분석 중이던 사진은 대기로 돌립니다)');
    void queue.stop();
  });

  const started = Date.now();
  queue.start();
  await queue.whenIdle();
  await queue.stop();
  console.log(`\n분석 ${doneCount}장 · ${sec(Date.now() - started)}${interrupted ? ' · 중간에 멈춤 (다시 실행하면 이어서)' : ''}`);

  repairBook(db, book.id, config.pairingWindowSec);
  printResult(db, book.id);
  db.close();
}

function printResult(db: ReturnType<typeof openDb>, bookId: string) {
  const photos = listPhotosInBook(db, bookId);
  const c = countByStatus(db, bookId);
  console.log(`\n━━ 이 책의 사진 ${photos.length}장 — 완료 ${c.done} · 실패 ${c.failed} · 대기 ${c.pending + c.processing} ━━`);
  const failed = photos.filter((p) => p.analysisStatus === 'failed');
  if (failed.length) {
    console.log('\n실패한 사진:');
    for (const p of failed) {
      const code = errorCodeFromStored(p.analysisError);
      console.log(`  ✘ ${p.filename} — ${p.analysisError}${code ? `\n    → ${ERROR_HINT[code]}` : ''}`);
    }
    console.log('  다시 분석: 같은 명령 끝에 --retry-failed 를 붙여 실행하세요');
  }
  const pairs = listCaptionPairs(db, bookId);
  if (pairs.length) {
    console.log('\n작품-캡션 짝:');
    for (const p of pairs) console.log(`  ${p.artwork.filename} ↔ ${p.caption.filename}  「${p.summary || '(캡션 글 없음)'}」${p.manual ? ' (손으로 지정)' : ''}`);
  }
  console.log('');
}

main().catch((err) => {
  console.error('예상치 못한 오류:', err);
  process.exitCode = 1;
});
