/**
 * npm run ai:try <사진> [--전시] [--live] [--model 모델이름] [--free-tags] [--px 768] [--no-guard] [--no-limit]
 * 사진 한 장을 Gemini 로 분석해 보고 결과와 걸린 시간을 보여 준다. (서재에 등록되지는 않음)
 *   --전시        전시 지시문과 1280px 로 분석 (기본은 건축, 1024px)
 *   --live        AI 가 쓰는 글을 실시간으로 흘려 보여 준다 (어디서 멈추는지 확인)
 *   --model       다른 Gemini 모델로 시험 (예: gemini-3.5-flash)
 *   --free-tags   표준 태그를 단어장으로 막지 않고 분석 (비교용)
 *   --px N        AI 에 보낼 사진 크기를 바꿔 시험 (예: 768)
 *   --no-guard    말 반복 감지기를 끄고 시험 (반복 고리가 어떻게 이어지는지 그대로 보기)
 *   --no-limit    답 길이 상한 없이 시험
 * 실패하면 끊기기 직전까지 AI 가 쓴 글 전체를 data/tmp/ai-try/ 에 저장한다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { analyzeOptionsFrom, analyzePhoto, AnalysisError, createProvider } from '../src/server/ai';
import { ERROR_HINT } from '../src/server/ai/errors';
import { parseRawAnalysis } from '../src/server/ai/schema';
import { assembleTags } from '../src/server/ai/slots';
import { ConfigError, loadConfig } from '../src/server/config';
import { ensureDataDir } from '../src/server/data-dir';
import { processPhoto } from '../src/server/images/pipeline';
import type { Domain } from '../src/server/vocab/vocabulary';
import { VocabularyStore } from '../src/server/vocab/vocabulary';

function parseArgs(argv: string[]) {
  const out = {
    file: '',
    domain: '건축' as Domain,
    model: undefined as string | undefined,
    restrictTags: true,
    live: false,
    px: 0,
    guard: true,
    limit: true,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--live') out.live = true;
    else if (a === '--px') out.px = Number(argv[++i]) || 0;
    else if (a === '--no-guard') out.guard = false;
    else if (a === '--no-limit') out.limit = false;
    else if (a === '--전시' || a === '--exhibition') out.domain = '전시';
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
    console.log('\n사용법: npm run ai:try ~/Desktop/IMG_1234.HEIC [--전시] [--model gemini-3.5-flash]\n');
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
  if (status.state === 'no_key' || status.state === 'model_missing') {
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

  const base = analyzeOptionsFrom(config);
  const opts = {
    ...base,
    restrictTags: args.restrictTags,
    repetitionGuard: args.guard && base.repetitionGuard,
    numPredict: args.limit ? base.numPredict : null,
    ...(args.px ? { analyzeMaxPx: args.px, analyzeMaxPxText: args.px } : {}),
  };
  const dim = (t: string) => `\x1b[2m${t}\x1b[0m`;
  let lastKind: 'answer' | 'thinking' | null = null;
  if (args.live) {
    console.log(`  설정: 사진 긴 변 ${config.gemini.maxPx}px · 답 길이 상한 ${opts.numPredict ? opts.numPredict[args.domain] : '없음'} · 말 반복 감지 ${opts.repetitionGuard ? '켬' : '끔'}`);
    console.log('\n  ── AI 가 쓰는 글 (실시간) ──');
  }
  const sec = (ms: number | null | undefined) => (ms === null || ms === undefined ? '-' : `${(ms / 1000).toFixed(1)}초`);
  const started = Date.now();
  try {
    const r = await analyzePhoto(provider, vocab, processed.image, args.domain, {
      ...opts,
      onText: args.live
        ? (chunk, kind) => {
            if (kind !== lastKind) process.stdout.write(kind === 'thinking' ? dim('\n  [생각] ') : '\n  [답] ');
            lastKind = kind;
            process.stdout.write(kind === 'thinking' ? dim(chunk) : chunk);
          }
        : undefined,
      onRetry: (reason) => {
        const why = reason === 'repetition' ? '말 반복으로 끊김' : reason === 'too_long' ? '답 길이 상한에 닿음' : '답 양식이 깨짐';
        console.log(`\n\n  ↻ ${why} → ${reason === 'parse_error' ? '한 번 더' : '짧게'} 다시 시도합니다`);
        lastKind = null;
      },
    });
    if (args.live) console.log('\n  ──────────────────────────\n');
    console.log(`  보낸 사진: ${r.image.width}×${r.image.height} (${Math.round(r.image.bytes / 1024)}KB)\n`);
    // AI 가 칸마다 답한 내용과, 코드가 모순으로 뺀 태그
    const raw = parseRawAnalysis(r.rawText);
    if (raw.ok) {
      const v = raw.value;
      const slots =
        args.domain === '전시'
          ? `촬영 대상 ${v.shot_type || '-'} · 매체 ${v.medium.join(', ') || '-'} · 주제 ${v.themes.join(', ') || '-'}`
          : `${v.setting || '-'} · 공간 ${v.program || '-'} · 재료 ${v.materials.join(', ') || '-'} · 요소 ${v.elements.join(', ') || '-'}`;
      console.log(`  AI 칸 답    ${slots}`);
      const removed = assembleTags(v, vocab, args.domain).removed;
      if (removed.length) console.log(`  모순이라 뺌  ${removed.join(', ')}`);
    }
    console.log(`  분야       ${r.result.domain}`);
    console.log(`  제목       ${r.result.title || '(없음)'}`);
    console.log(`  표준 태그   ${r.result.tags.join(', ') || '(없음)'}`);
    console.log(`  보조 태그   ${r.result.extraTags.join(', ') || '(없음)'}`);
    console.log(`  설명       ${r.result.description || '(없음)'}`);
    console.log(`  사진 속 글자${r.result.ocrText ? `\n${r.result.ocrText.split('\n').map((l) => `    │ ${l}`).join('\n')}` : '  (없음)'}`);
    const st = r.stats;
    console.log(`\n  걸린 시간: ${sec(Date.now() - started)}`);
    console.log(`    모델 불러오기 ${sec(st.loadMs)} · 사진 읽기 ${sec(st.promptMs)} · 글 쓰기 ${sec(st.evalMs)} (${st.outputTokens ?? '-'}토큰, 초당 ${st.tokensPerSec ?? '-'}토큰)`);
    const notes = [];
    if (r.attempts > 1) notes.push(`${r.attempts}번 시도 (${r.retryReason === 'repetition' ? '말 반복' : r.retryReason === 'too_long' ? '길이 초과' : '양식 오류'} 뒤 성공)`);
    if (r.truncated) notes.push('답 길이 상한에서 끊긴 답의 앞부분을 살려 씀');
    if (st.tokensPerSec !== null && st.tokensPerSec !== undefined && st.tokensPerSec < 5) notes.push('글 쓰는 속도가 느림 → npm run doctor 로 메모리 확인');
    if (notes.length) console.log(`    ${notes.join(' · ')}`);
    console.log('');
  } catch (err) {
    if (!(err instanceof AnalysisError)) throw err;
    if (args.live) console.log('\n  ──────────────────────────');
    console.log(`\n  ✘ ${err.message} (${sec(Date.now() - started)})\n    → ${ERROR_HINT[err.code]}`);
    const tail = (t: string, n: number) => (t.length > n ? `…${t.slice(-n)}` : t);
    if (err.thinking) console.log(`\n  생각 글 ${err.thinking.length}자 (마지막 부분):\n    ${dim(tail(err.thinking, 300).replace(/\n/g, ' '))}`);
    if (err.partial) console.log(`\n  끊기기 직전 AI 가 쓴 답 ${err.partial.length}자 (마지막 부분):\n    ${tail(err.partial, 400)}`);
    if (err.partial || err.thinking) {
      const dir = path.join(config.dataDir, 'tmp', 'ai-try');
      fs.mkdirSync(dir, { recursive: true });
      const out = path.join(dir, `${path.parse(file).name}-실패.txt`);
      fs.writeFileSync(out, `${err.message}\n\n── 답 ──\n${err.partial}\n\n── 생각 ──\n${err.thinking}\n`);
      console.log(`\n  전체 글 저장: ${out}`);
    } else {
      console.log('\n  AI 가 글자를 하나도 쓰지 않았습니다 (사진을 읽는 단계에서 멈춤).');
    }
    console.log('');
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('예상치 못한 오류:', err);
  process.exitCode = 1;
});
