/**
 * npm run doctor — 답사 서재 자가진단
 * 실행에 필요한 것들이 준비됐는지 하나씩 확인하고, 문제마다 해결 방법을 한 줄로 알려 준다.
 */
import { spawnSync } from 'node:child_process';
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
    let note = '설치됨, 사진 인식 가능';
    if (caps.includes('thinking')) {
      note += config.ai.think ? ', 생각 모드 켬(느릴 수 있음)' : ', 생각 모드 끔으로 사용';
    }
    add({ level: 'ok', label: `모델 ${model}`, detail: note });
  } catch (err) {
    add({ level: 'warn', label: `모델 ${model}`, detail: `기능 정보를 읽지 못했습니다 (${(err as Error).message})` });
  }

  // 4) 비교 후보 (정확도 시험에서 함께 비교)
  const instruct = model.endsWith('-instruct') ? null : `${model}-instruct`;
  if (instruct && model.includes(':')) {
    add(
      has(instruct)
        ? { level: 'ok', label: `비교 모델 ${instruct}`, detail: '설치됨 (정확도 시험에서 함께 비교)' }
        : {
            level: 'warn',
            label: `비교 모델 ${instruct}`,
            detail: '설치 안 됨 (없어도 실행에는 문제 없음)',
            fix: `ollama pull ${instruct}`,
          },
    );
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
