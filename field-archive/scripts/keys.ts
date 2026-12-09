/**
 * npm run keys — Gemini·카카오 키를 .env 에 넣는다 (화면의 [키 설정] 과 같은 일을 터미널에서).
 * 키는 이 컴퓨터의 field-archive/.env 에만 저장된다. 입력한 키는 화면에 보이지 않는다.
 * 그냥 Enter 를 누르면 지금 값을 그대로 둔다.
 */
import readline from 'node:readline';
import { GeminiClient } from '../src/server/ai/gemini';
import { DEFAULT_GEMINI_MODEL, PROJECT_ROOT, readEnvFile } from '../src/server/config';
import { cleanKey, KeyFormatError, type KeyName, label, maskKey, writeEnvKeys } from '../src/server/env-file';
import { kakaoOrigins } from '../src/server/routes/settings';

/** 입력을 화면에 보이지 않게 받는다 (비밀번호처럼) */
function askHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const out = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
    let muted = false;
    out._writeToOutput = (s: string) => {
      if (!muted) return void process.stdout.write(s);
      // 줄 다시 그리기(지우기 등)에는 입력한 글자가 통째로 들어 있다 → 질문과 점만 다시 그린다
      if (s.includes(question)) return void process.stdout.write(`\r\x1b[K${question}${'•'.repeat(Math.min((rl as unknown as { line: string }).line.length, 40))}`);
      if (s === '\r\n' || s === '\n') return void process.stdout.write(s);
      process.stdout.write('•'.repeat(Math.min(s.length, 40)));
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
    muted = true;
  });
}

async function askKey(name: KeyName, current: string, help: string[]): Promise<string | undefined> {
  console.log(`\n■ ${label(name)}  (지금: ${current ? maskKey(current) : '없음'})`);
  for (const h of help) console.log(`  ${h}`);
  for (;;) {
    const raw = await askHidden('  붙여 넣고 Enter (그대로 두려면 그냥 Enter): ');
    if (!raw.trim()) return undefined;
    try {
      return cleanKey(name, raw);
    } catch (err) {
      if (err instanceof KeyFormatError) console.log(`  ✘ ${err.message}`);
      else throw err;
    }
  }
}

async function main() {
  const env = readEnvFile();
  const port = Number(env.PORT) || 4310;
  console.log('\nARCHIVIST 키 설정 — 키는 이 컴퓨터의 field-archive/.env 에만 저장됩니다 (채팅·메일로 보내지 마세요)');

  const gemini = await askKey('GEMINI_API_KEY', env.GEMINI_API_KEY ?? '', ['키 받기: https://aistudio.google.com/apikey → Create API key → 복사 (보통 AIza 로 시작)']);
  const kakao = await askKey('VITE_KAKAO_JS_KEY', env.VITE_KAKAO_JS_KEY || env.KAKAO_JS_KEY || '', [
    "키 받기: https://developers.kakao.com → 내 애플리케이션 → 앱 키 → 'JavaScript 키' (REST API 키 아님)",
    `그리고 같은 앱의 플랫폼 → Web → 사이트 도메인에 ${kakaoOrigins(port).join(' , ')} 등록`,
    '제품 설정 → 카카오맵 → 사용 설정 ON',
  ]);

  const values: Partial<Record<KeyName, string>> = {};
  if (gemini !== undefined) values.GEMINI_API_KEY = gemini;
  if (kakao !== undefined) values.VITE_KAKAO_JS_KEY = kakao;
  if (!Object.keys(values).length) {
    console.log('\n바꾼 것이 없습니다.\n');
    return;
  }
  const saved = writeEnvKeys(PROJECT_ROOT, values);
  console.log(`\n✔ ${saved.file} 에 ${saved.created ? '새로 만들어 ' : ''}저장했습니다: ${Object.keys(values).join(', ')}`);

  if (values.GEMINI_API_KEY) {
    process.stdout.write('  Gemini 에 키를 확인하는 중… ');
    const client = new GeminiClient({
      apiKey: values.GEMINI_API_KEY,
      model: env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL,
      baseUrl: (env.GEMINI_BASE_URL?.trim() || 'https://generativelanguage.googleapis.com').replace(/\/+$/, ''),
      timeoutMs: 15_000,
    });
    const r = await client.check();
    console.log(r.ok ? `✔ 연결됨 (${r.displayName ?? client.model})` : `✘ ${r.message}`);
  }
  if (process.env.GEMINI_API_KEY?.trim() || process.env.VITE_KAKAO_JS_KEY?.trim())
    console.log('  ! 터미널에 같은 이름의 값이 따로 지정돼 있어 .env 보다 우선합니다. ~/.zshrc 등에서 그 줄을 지워 주세요.');
  console.log('\n이미 켜져 있는 서재는 껐다(Ctrl+C) 다시 npm start 하면 새 키를 씁니다. (화면의 [키 설정] 으로 넣으면 껐다 켤 필요 없음)\n');
}

main().catch((err) => {
  console.error('키 설정 중 오류:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
