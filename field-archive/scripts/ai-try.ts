/**
 * npm run ai:try <사진> [--전시] [--model 모델이름] [--free-tags]
 * 사진 한 장을 맥의 Ollama 로 분석해 보고 결과와 걸린 시간을 보여 준다. (서재에 등록되지는 않음)
 *   --전시        전시 지시문과 1280px 로 분석 (기본은 건축, 1024px)
 *   --model       다른 모델로 시험 (예: qwen3-vl:2b-instruct)
 *   --free-tags   표준 태그를 단어장으로 막지 않고 분석 (비교용)
 */
import fs from 'node:fs';
import path from 'node:path';
import { analyzePhoto, AnalysisError, createProvider } from '../src/server/ai';
import { ERROR_HINT } from '../src/server/ai/errors';
import { ConfigError, loadConfig } from '../src/server/config';
import { ensureDataDir } from '../src/server/data-dir';
import { processPhoto } from '../src/server/images/pipeline';
import type { Domain } from '../src/server/vocab/vocabulary';
import { VocabularyStore } from '../src/server/vocab/vocabulary';

function parseArgs(argv: string[]) {
  const out = { file: '', domain: '건축' as Domain, model: undefined as string | undefined, restrictTags: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--전시' || a === '--exhibition') out.domain = '전시';
    else if (a === '--건축' || a === '--architecture') out.domain = '건축';
    else if (a === '--model') out.model = argv[++i];
    else if (a === '--free-tags') out.restrictTags = false;
    else if (!out.file) out.file = a;
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.file) {
    console.log('\n사용법: npm run ai:try ~/Desktop/IMG_1234.HEIC [--전시] [--model qwen3-vl:2b-instruct]\n');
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
  ensureDataDir(config.dataDir);
  const file = path.resolve(args.file.replace(/^~(?=$|\/)/, process.env.HOME ?? '~'));
  if (!fs.existsSync(file)) {
    console.log(`\n✘ 사진을 찾을 수 없습니다: ${args.file}\n`);
    process.exitCode = 1;
    return;
  }

  const provider = createProvider(config, { model: args.model });
  const vocab = new VocabularyStore(config.dataDir).vocabulary;
  console.log(`\nAI 분석 시험 — ${path.basename(file)} · ${args.domain} · ${provider.model}${args.restrictTags ? '' : ' · 태그 자유'}\n`);

  const status = await provider.status();
  console.log(`  상태: ${status.message}`);
  if (status.state === 'not_running' || status.state === 'model_missing') {
    process.exitCode = 1;
    return;
  }

  const processed = await processPhoto(fs.readFileSync(file), path.basename(file), {
    storeMaxPx: config.image.storeMaxPx,
    thumbPx: config.image.thumbPx,
    webpQuality: config.image.webpQuality,
    heicDecoder: config.image.heicDecoder,
    tmpDir: path.join(config.dataDir, 'tmp'),
  });
  if (processed.status !== 'processed') return;

  try {
    const started = Date.now();
    const r = await analyzePhoto(provider, vocab, processed.image, args.domain, {
      restrictTags: args.restrictTags,
      analyzeMaxPx: config.image.analyzeMaxPx,
      analyzeMaxPxText: config.image.analyzeMaxPxText,
    });
    const sec = (ms: number | null) => (ms === null ? '-' : `${(ms / 1000).toFixed(1)}초`);
    console.log(`  보낸 사진: ${r.image.width}×${r.image.height} (${Math.round(r.image.bytes / 1024)}KB)\n`);
    console.log(`  분야       ${r.result.domain}`);
    console.log(`  제목       ${r.result.title || '(없음)'}`);
    console.log(`  표준 태그   ${r.result.tags.join(', ') || '(없음)'}`);
    console.log(`  보조 태그   ${r.result.extraTags.join(', ') || '(없음)'}`);
    console.log(`  설명       ${r.result.description || '(없음)'}`);
    console.log(`  사진 속 글자${r.result.ocrText ? `\n${r.result.ocrText.split('\n').map((l) => `    │ ${l}`).join('\n')}` : '  (없음)'}`);
    console.log(
      `\n  걸린 시간: ${sec(Date.now() - started)} (AI ${sec(r.stats.totalMs)} · 모델 올리기 ${sec(r.stats.loadMs)} · 답 ${r.stats.outputTokens ?? '-'}토큰)${r.attempts > 1 ? ` · ${r.attempts}번 시도` : ''}\n`,
    );
  } catch (err) {
    if (err instanceof AnalysisError) {
      console.log(`\n  ✘ ${err.message}\n    → ${ERROR_HINT[err.code]}\n`);
      process.exitCode = 1;
    } else throw err;
  }
}

main().catch((err) => {
  console.error('예상치 못한 오류:', err);
  process.exitCode = 1;
});
