/**
 * npm run doctor — 답사 서재 자가진단
 * 실행에 필요한 것들이 준비됐는지 하나씩 확인하고, 문제마다 해결 방법을 한 줄로 알려 준다.
 */
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import { type AppConfig, ConfigError, loadConfig } from '../src/server/config';
import { ensureDataDir } from '../src/server/data-dir';

type Level = 'ok' | 'warn' | 'fail';
interface Check {
  level: Level;
  label: string;
  detail: string;
  fix?: string;
}

const results: Check[] = [];
const add = (c: Check) => results.push(c);

async function getJson(url: string, init?: RequestInit, timeoutMs = 5000): Promise<unknown> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status} ${body.slice(0, 200)}`);
  }
  return res.json();
}

function checkNode() {
  const major = Number(process.versions.node.split('.')[0]);
  if (major >= 22) add({ level: 'ok', label: 'Node', detail: `${process.versions.node} — 사용 가능` });
  else
    add({
      level: 'fail',
      label: 'Node',
      detail: `${process.versions.node} — 버전이 낮습니다`,
      fix: 'https://nodejs.org 에서 LTS 버전을 설치하세요',
    });
}

function checkConfig(): AppConfig | null {
  try {
    const config = loadConfig();
    add({ level: 'ok', label: '설정(.env)', detail: '문제 없음' });
    return config;
  } catch (err) {
    if (err instanceof ConfigError) {
      for (const p of err.problems)
        add({ level: 'fail', label: '설정(.env)', detail: p, fix: '.env 파일에서 해당 줄을 고치세요' });
      return null;
    }
    throw err;
  }
}

function checkDataDir(config: AppConfig) {
  try {
    ensureDataDir(config.dataDir);
    add({ level: 'ok', label: 'data 폴더', detail: `읽기·쓰기 가능 (${config.dataDir})` });
  } catch (err) {
    add({
      level: 'fail',
      label: 'data 폴더',
      detail: (err as Error).message,
      fix: '폴더 권한을 확인하거나 .env 의 DATA_DIR 을 다른 위치로 바꾸세요',
    });
  }
}

async function checkOllama(config: AppConfig) {
  const base = config.ai.ollamaHost;

  // 1) 연결
  let version: string;
  try {
    const v = (await getJson(`${base}/api/version`)) as { version?: string };
    version = v.version ?? '알 수 없음';
    add({ level: 'ok', label: 'Ollama 연결', detail: version });
  } catch (err) {
    add({
      level: 'fail',
      label: 'Ollama 연결',
      detail: `${base} 에 연결할 수 없습니다 (${(err as Error).message})`,
      fix: 'Ollama 앱을 실행하거나 터미널에서 `ollama serve` 를 실행하세요',
    });
    return;
  }

  // 2) 모델 설치 여부
  const model = config.ai.model;
  let installed: string[] = [];
  try {
    const tags = (await getJson(`${base}/api/tags`)) as { models?: { name: string }[] };
    installed = (tags.models ?? []).map((m) => m.name);
  } catch (err) {
    add({ level: 'fail', label: '모델 목록', detail: (err as Error).message });
    return;
  }
  const has = (name: string) => installed.includes(name) || installed.includes(`${name}:latest`);
  if (!has(model)) {
    add({
      level: 'fail',
      label: `모델 ${model}`,
      detail: '설치되어 있지 않습니다',
      fix: `ollama pull ${model}`,
    });
    return;
  }

  // 3) 사진 인식·생각 모드 지원 여부
  try {
    const show = (await getJson(
      `${base}/api/show`,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model }) },
      15000,
    )) as { capabilities?: string[] };
    const caps = show.capabilities ?? [];
    if (!caps.includes('vision')) {
      add({
        level: 'fail',
        label: `모델 ${model}`,
        detail: '설치됨, 그러나 사진을 볼 수 없는 모델입니다',
        fix: '.env 의 OLLAMA_MODEL 을 qwen3-vl 계열로 바꾸세요',
      });
      return;
    }
    if (caps.includes('thinking')) {
      add({
        level: 'warn',
        label: `모델 ${model}`,
        detail: "설치됨, 그러나 '생각하는 버전'이라 답이 늦게 나와 시간 초과가 잦습니다 (맥북 에어 시험에서 4장 모두 시간 초과)",
        fix: '.env 의 OLLAMA_MODEL 을 qwen3-vl:2b-instruct 로 바꾸세요',
      });
    } else {
      add({ level: 'ok', label: `모델 ${model}`, detail: '설치됨, 사진 인식 가능' });
    }
  } catch (err) {
    add({ level: 'warn', label: `모델 ${model}`, detail: `기능 정보를 읽지 못했습니다 (${(err as Error).message})` });
  }

  // 4) 비교 후보 (정확도 시험에서 함께 비교) — 없어도 괜찮다
  const other = model.endsWith('-instruct') ? model.replace(/-instruct$/, '') : `${model}-instruct`;
  if (model.includes(':')) {
    add({
      level: 'ok',
      label: `비교 모델 ${other}`,
      detail: has(other) ? '설치됨 (eval:ai 에서 함께 비교)' : '설치 안 됨 (없어도 괜찮음, 비교 시험에서만 건너뜀)',
    });
  }

  // 5) AI 설정 — 맥북 에어 --tune 시험으로 정한 값과 다르면 알려 준다
  const ai = config.ai;
  const fixes: string[] = [];
  if (ai.numCtx > 8192) fixes.push(`OLLAMA_NUM_CTX=8192 (지금 ${ai.numCtx}, 메모리를 많이 씀)`);
  if (!ai.repetitionGuard) fixes.push('AI_REPETITION_GUARD=true');
  if (!ai.repeatPenalty) fixes.push('OLLAMA_REPEAT_PENALTY=1.1 (시험에서 가장 빠르고 실패 0건)');
  add({
    level: fixes.length ? 'warn' : 'ok',
    label: 'AI 설정',
    detail: `기억 ${ai.numCtx} · 답 길이 상한 건축 ${ai.numPredict.건축} / 전시 ${ai.numPredict.전시} · 말 반복 감지 ${ai.repetitionGuard ? '켬' : '끔'} · 반복 억제 ${ai.repeatPenalty ?? '끔'} · 건축 사진 ${config.image.analyzeMaxPx}px`,
    fix: fixes.length ? `.env 에서 바꾸세요: ${fixes.join(', ')}` : undefined,
  });

  // 6) 메모리 — 모델을 실제 설정으로 불러와서, 빠른 쪽(GPU)에 다 올라갔는지 본다
  await checkMemory(config);
}

async function checkMemory(config: AppConfig) {
  const base = config.ai.ollamaHost;
  const model = config.ai.model;
  const gb = (b: number) => (b / 1024 ** 3).toFixed(1);
  const macGb = os.totalmem();
  const macNote = `맥 메모리 ${Math.round(macGb / 1024 ** 3)}GB`;
  try {
    const started = Date.now();
    await getJson(
      `${base}/api/chat`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model, messages: [], keep_alive: config.ai.keepAlive, options: { num_ctx: config.ai.numCtx } }),
      },
      120_000,
    );
    const loadSec = ((Date.now() - started) / 1000).toFixed(1);
    const ps = (await getJson(`${base}/api/ps`)) as { models?: Array<{ name: string; model?: string; size?: number; size_vram?: number; context_length?: number }> };
    const m = (ps.models ?? []).find((x) => x.name === model || x.model === model || x.name === `${model}:latest`);
    if (!m || !m.size) {
      add({ level: 'warn', label: '메모리', detail: `${macNote} · 모델 적재 상태를 읽지 못했습니다` });
      return;
    }
    const vram = m.size_vram ?? 0;
    const onGpu = vram / m.size;
    const ctx = m.context_length ? ` · 기억 ${m.context_length}` : '';
    if (onGpu >= 0.95) {
      add({ level: 'ok', label: '메모리', detail: `${macNote} · 모델 ${gb(m.size)}GB 전부 빠른 쪽(GPU)에 올라감${ctx} · 불러오기 ${loadSec}초` });
    } else {
      add({
        level: 'warn',
        label: '메모리',
        detail: `${macNote} · 모델 ${gb(m.size)}GB 중 ${Math.round((1 - onGpu) * 100)}% 가 느린 쪽(CPU)에서 돌아갑니다${ctx} — 분석이 많이 느려집니다`,
        fix: '다른 앱(특히 브라우저 탭)을 닫고 다시 확인하세요. 그래도 같으면 .env 의 OLLAMA_NUM_CTX 를 낮추세요',
      });
    }
  } catch (err) {
    add({ level: 'warn', label: '메모리', detail: `${macNote} · 모델을 불러오지 못했습니다 (${(err as Error).message})` });
  }
}

function checkHeic(config: AppConfig) {
  const wantSips = config.image.heicDecoder === 'sips' || (config.image.heicDecoder === 'auto' && process.platform === 'darwin');
  if (!wantSips) {
    add({
      level: 'ok',
      label: 'HEIC 변환',
      detail: process.platform === 'darwin' ? 'libheif 방식으로 설정됨' : '맥이 아니므로 libheif 방식 사용 (사진 처리 단계에서 설치)',
    });
    return;
  }
  const r = spawnSync('sips', ['--help'], { encoding: 'utf8' });
  if (r.error) {
    add({
      level: 'fail',
      label: 'HEIC 변환(sips)',
      detail: 'sips 를 찾을 수 없습니다',
      fix: '.env 의 HEIC_DECODER 를 libheif 로 바꾸세요',
    });
  } else {
    add({ level: 'ok', label: 'HEIC 변환(sips)', detail: '사용 가능' });
  }
}

async function main() {
  console.log('\n답사 서재 자가진단\n');
  checkNode();
  const config = checkConfig();
  if (config) {
    checkDataDir(config);
    await checkOllama(config);
    checkHeic(config);
  }

  const icon: Record<Level, string> = { ok: '\x1b[32m✔\x1b[0m', warn: '\x1b[33m!\x1b[0m', fail: '\x1b[31m✘\x1b[0m' };
  for (const r of results) {
    console.log(` ${icon[r.level]} ${r.label} — ${r.detail}`);
    if (r.fix && r.level !== 'ok') console.log(`     → 해결: ${r.fix}`);
  }
  const fails = results.filter((r) => r.level === 'fail').length;
  console.log(fails === 0 ? '\n모두 준비되었습니다.\n' : `\n${fails}개 항목을 해결해야 합니다.\n`);
  process.exitCode = fails === 0 ? 0 : 1;
}

main().catch((err) => {
  console.error('자가진단 중 예상치 못한 오류:', err);
  process.exitCode = 1;
});
