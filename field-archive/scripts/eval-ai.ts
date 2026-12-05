/**
 * npm run eval:ai [--tune] [--models a,b] [--sizes] [--limit N]
 * 시험 사진을 여러 조합으로 분석해 정확도·속도를 비교한다. 정답지가 비어 있어도 비교표는 볼 수 있다.
 *   기본 조합: 설정의 모델(qwen3-vl:2b-instruct) × 태그 막기/자유
 *   --tune    설정 비교 4조합: ① 처음 설정 ② 안전 설정 ③ ②+건축768px ④ ②+반복억제1.1
 *   --models  여러 모델 비교 (예: --models qwen3-vl:2b-instruct,qwen3-vl:2b)
 *   --sizes   전시 사진을 1024px 로도 보내 1280px 와 비교
 *   --limit   앞에서부터 N장만
 */
import fs from 'node:fs';
import path from 'node:path';
import { analyzeOptionsFrom, createProvider } from '../src/server/ai';
import { ConfigError, loadConfig } from '../src/server/config';
import { ensureDataDir } from '../src/server/data-dir';
import { evalPaths, saveReport } from '../src/server/eval';
import { listSamplePhotos, readAnswerKey, syncAnswerKey } from '../src/server/eval/answer-key';
import { terminalReport } from '../src/server/eval/report';
import { defaultCombos, type EvalReport, loadEvalPhotos, runEval, tuneCombos } from '../src/server/eval/runner';
import { VocabularyStore } from '../src/server/vocab/vocabulary';

function parseArgs(argv: string[]) {
  const out = { models: undefined as string[] | undefined, sizes: false, limit: 0, tune: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--models') out.models = (argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--sizes') out.sizes = true;
    else if (a === '--tune') out.tune = true;
    else if (a === '--limit') out.limit = Number(argv[++i]) || 0;
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    console.error(err instanceof ConfigError ? err.message : err);
    process.exitCode = 1;
    return;
  }
  ensureDataDir(config.dataDir);
  const p = evalPaths(config.dataDir);
  let files = listSamplePhotos(p.samples);
  if (files.length === 0) {
    console.log(`\n시험 사진이 없습니다. 아래 폴더에 사진 5~20장을 넣어 주세요.\n  ${p.samples}\n`);
    process.exitCode = 1;
    return;
  }
  if (args.limit > 0) files = files.slice(0, args.limit);
  // 정답지가 없으면 빈 정답지를 만들어 둔다 (있으면 건드리지 않음 — Numbers 로 열려 있을 수 있음)
  if (!fs.existsSync(p.answerKey)) syncAnswerKey(p.samples, p.answerKey);

  const vocab = new VocabularyStore(config.dataDir).vocabulary;
  const answers = readAnswerKey(p.answerKey);
  const startedAt = new Date().toISOString();

  console.log(`\nAI 정확도·속도 시험 — 사진 ${files.length}장`);
  console.log('사진 준비 중 (HEIC 풀기·바로 세우기)…');
  const { photos, skipped } = await loadEvalPhotos(p.samples, files, answers, {
    storeMaxPx: config.image.storeMaxPx,
    thumbPx: 240,
    webpQuality: config.image.webpQuality,
    heicDecoder: config.image.heicDecoder,
    tmpDir: path.join(config.dataDir, 'tmp'),
  });

  const combos = args.tune
    ? tuneCombos(args.models?.[0] ?? config.ai.model, {
        exhibitionPx: config.image.analyzeMaxPxText,
        numCtx: Math.min(config.ai.numCtx, 8192),
        numPredict: config.ai.numPredict,
      })
    : defaultCombos(config.ai.model, { models: args.models, withSizes: args.sizes, exhibitionPx: config.image.analyzeMaxPxText });
  if (args.tune) console.log(`설정 비교 — 모델 ${combos[0]!.model} · 태그막기 고정, 설정 4가지`);
  const combosReport = await runEval(photos, combos, {
    vocab,
    makeProvider: (model) => createProvider(config, { model }),
    analyzeMaxPx: config.image.analyzeMaxPx,
    baseOptions: analyzeOptionsFrom(config),
    log: (line) => console.log(line),
  });

  const report: EvalReport = {
    startedAt,
    finishedAt: new Date().toISOString(),
    photos: photos.map(({ image: _i, thumbnail, ...rest }) => ({ ...rest, thumbnailBase64: thumbnail.toString('base64') })),
    skippedFiles: skipped,
    combos: combosReport,
  };
  console.log(terminalReport(report));
  const saved = saveReport(p.reports, report, vocab);
  console.log(`보고서 (사진과 함께 나란히 보기): ${saved.html}`);
  console.log(`브라우저로 열기: open "${path.relative(process.cwd(), saved.latest)}"\n`);
}

main().catch((err) => {
  console.error('예상치 못한 오류:', err);
  process.exitCode = 1;
});
