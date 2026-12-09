/**
 * npm run doctor — 답사 서재 자가진단
 * 실행에 필요한 것들이 준비됐는지 하나씩 확인하고, 문제마다 해결 방법을 한 줄로 알려 준다.
 */
import { spawnSync } from 'node:child_process';
import { GeminiClient } from '../src/server/ai/gemini';
import { type AppConfig, ConfigError, loadConfig } from '../src/server/config';
import { ensureDataDir } from '../src/server/data-dir';
import { maskKey } from '../src/server/env-file';
import { kakaoOrigins } from '../src/server/routes/settings';

type Level = 'ok' | 'warn' | 'fail';
interface Check {
  level: Level;
  label: string;
  detail: string;
  fix?: string;
}

const results: Check[] = [];
const add = (c: Check) => results.push(c);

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

/** Gemini 키 — 실제로 Google 에 물어본다 (모델 정보 한 번 읽기, 사진은 보내지 않음) */
async function checkGemini(config: AppConfig) {
  const g = config.gemini;
  if (!g.apiKey) {
    add({
      level: 'fail',
      label: 'Gemini 키',
      detail: '없습니다 — 사진 분석이 멈춰 기다립니다',
      fix: 'npm run keys 로 넣거나, 서재 화면 아래 상태 줄의 [키 설정] 에서 넣으세요 (키 받기: https://aistudio.google.com/apikey)',
    });
    return;
  }
  if (process.env.GEMINI_API_KEY?.trim()) add({ level: 'warn', label: 'Gemini 키', detail: '터미널에서 지정한 GEMINI_API_KEY 가 .env 보다 우선합니다', fix: '터미널 설정(~/.zshrc 등)의 GEMINI_API_KEY 줄을 지우세요' });
  const client = new GeminiClient({ apiKey: g.apiKey, model: g.model, baseUrl: g.baseUrl, timeoutMs: 15_000 });
  const r = await client.check();
  if (r.ok) add({ level: 'ok', label: 'Gemini 키', detail: `${maskKey(g.apiKey)} · 모델 ${g.model}${r.displayName ? ` (${r.displayName})` : ''} 사용 가능` });
  else add({ level: 'fail', label: 'Gemini 키', detail: `${maskKey(g.apiKey)} · ${r.message}`, fix: 'npm run keys 로 키를 다시 넣으세요' });
}

/** 카카오 지도 JavaScript 키 — 모양만 확인하고, 카카오 콘솔에 등록할 주소를 알려 준다 (실제 확인은 화면의 KAKAO DIAG) */
function checkKakao(config: AppConfig) {
  const k = config.kakao.jsKey;
  const origins = kakaoOrigins(config.port).join(' , ');
  if (!k) {
    add({
      level: 'warn',
      label: '카카오 지도 키',
      detail: '없습니다 — 지도 대신 좌표 도식으로 보여 줍니다',
      fix: `npm run keys 로 'JavaScript 키' 를 넣고, 카카오 개발자 콘솔 → 플랫폼 → Web 사이트 도메인에 ${origins} 등록`,
    });
    return;
  }
  if (!/^[0-9a-fA-F]{32}$/.test(k)) {
    add({ level: 'fail', label: '카카오 지도 키', detail: `${maskKey(k)} · 모양이 다릅니다 (JavaScript 키는 영문·숫자 32자)`, fix: "카카오 개발자 콘솔 → 앱 키 → 'JavaScript 키' 를 npm run keys 로 다시 넣으세요" });
    return;
  }
  add({ level: 'ok', label: '카카오 지도 키', detail: `${maskKey(k)} · 카카오 콘솔 Web 사이트 도메인에 ${origins} 가 등록돼 있어야 지도가 뜹니다` });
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
    await checkGemini(config);
    checkKakao(config);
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
