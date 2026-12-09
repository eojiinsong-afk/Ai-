/**
 * .env 파일에 키를 적어 넣는다 — 화면의 [키 설정] 과 `npm run keys` 가 같이 쓴다.
 * 이미 있는 줄은 그 자리에서 값만 바꾸고, 없으면 맨 아래에 붙인다. 다른 줄(주석·설정)은 한 글자도 건드리지 않는다.
 * 키는 이 컴퓨터의 field-archive/.env 에만 저장된다 (git 에도 올라가지 않음 — .gitignore).
 */
import fs from 'node:fs';
import path from 'node:path';

/** 화면·명령에서 받는 키 이름 */
export const KEY_NAMES = ['GEMINI_API_KEY', 'VITE_KAKAO_JS_KEY'] as const;
export type KeyName = (typeof KEY_NAMES)[number];

/** 같은 뜻의 예전 이름 — 새 키를 적을 때 예전 줄이 남아 헷갈리지 않게 주석으로 돌린다 */
const LEGACY: Partial<Record<KeyName, string[]>> = { VITE_KAKAO_JS_KEY: ['KAKAO_JS_KEY'] };

export class KeyFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KeyFormatError';
  }
}

/**
 * 붙여 넣은 값을 다듬는다: 앞뒤 공백·따옴표, 'GEMINI_API_KEY=' 같은 이름표, 'KakaoAK ' 머리말을 걷어 낸다.
 * 빈 문자열은 '키 지우기'.
 */
export function cleanKey(name: KeyName, raw: string): string {
  let v = raw.trim();
  v = v.replace(/^(export\s+)?[A-Z_]+\s*=\s*/, '');
  v = v.replace(/^['"`]+|['"`]+$/g, '').trim();
  v = v.replace(/^(KakaoAK|Bearer)\s+/i, '');
  if (!v) return '';
  if (/\s/.test(v)) throw new KeyFormatError(`${label(name)}에 빈칸이나 줄바꿈이 들어 있습니다. 키만 다시 복사해 붙여 넣어 주세요`);
  if (!/^[A-Za-z0-9_\-.]+$/.test(v)) throw new KeyFormatError(`${label(name)}에 쓸 수 없는 글자가 있습니다 (영문·숫자·-·_ 만). 키만 다시 복사해 주세요`);
  if (name === 'GEMINI_API_KEY' && v.length < 20) throw new KeyFormatError('Gemini 키가 너무 짧습니다. aistudio.google.com/apikey 에서 키 전체를 복사해 주세요 (보통 AIza 로 시작, 39자)');
  if (name === 'VITE_KAKAO_JS_KEY' && !/^[0-9a-fA-F]{32}$/.test(v))
    throw new KeyFormatError(`카카오 JavaScript 키는 영문·숫자 32자입니다 (지금 ${v.length}자). 카카오 개발자 콘솔 → 앱 키 → 'JavaScript 키' 를 복사해 주세요`);
  return v;
}

export function label(name: KeyName): string {
  return name === 'GEMINI_API_KEY' ? 'Gemini API 키' : '카카오 JavaScript 키';
}

/** 화면에 보여 줄 가린 키: AIza…x9Qc (끝 4자만) */
export function maskKey(v: string): string {
  if (!v) return '';
  return v.length <= 8 ? '•'.repeat(v.length) : `${v.slice(0, 4)}${'•'.repeat(6)}${v.slice(-4)}`;
}

const lineRe = (name: string) => new RegExp(`^\\s*(export\\s+)?${name}\\s*=`);
const commentedRe = (name: string) => new RegExp(`^\\s*#\\s*${name}\\s*=`);

/** .env 내용(문자열)에 키를 적용한 새 내용을 돌려준다 (파일을 건드리지 않음 — 시험하기 쉽게) */
export function applyEnvKeys(text: string, values: Partial<Record<KeyName, string>>): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.length ? text.split(/\r?\n/) : [];
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const appended: string[] = [];
  for (const name of KEY_NAMES) {
    const value = values[name];
    if (value === undefined) continue;
    const line = `${name}=${value}`;
    let idx = lines.findIndex((l) => lineRe(name).test(l));
    // 같은 이름이 여러 줄이면 dotenv 는 첫 줄을 쓴다 → 첫 줄만 바꾸고 나머지는 주석으로
    for (let i = idx + 1; idx >= 0 && i < lines.length; i++) if (lineRe(name).test(lines[i]!)) lines[i] = `# ${lines[i]!.trim()}  (← 위 줄이 쓰입니다)`;
    if (idx < 0) idx = lines.findIndex((l) => commentedRe(name).test(l));
    if (idx >= 0) lines[idx] = line;
    else appended.push(line);
    for (const old of LEGACY[name] ?? []) {
      for (let i = 0; i < lines.length; i++) if (lineRe(old).test(lines[i]!)) lines[i] = `# ${lines[i]!.trim()}  (← 예전 이름, ${name} 을 씁니다)`;
    }
  }
  if (appended.length) {
    if (lines.length && lines[lines.length - 1]!.trim() !== '') lines.push('');
    lines.push('# ── [키 설정] 으로 적은 키 ──', ...appended);
  }
  return lines.join(eol) + eol;
}

/**
 * field-archive/.env 에 키를 적는다. 파일이 없으면 .env.example 을 바탕으로 새로 만든다.
 * 쓰다가 끊겨도 반쯤 쓴 파일이 남지 않게 임시 파일에 쓴 뒤 바꿔 끼운다.
 */
export function writeEnvKeys(projectRoot: string, values: Partial<Record<KeyName, string>>): { file: string; created: boolean } {
  const file = path.join(projectRoot, '.env');
  const exists = fs.existsSync(file);
  const example = path.join(projectRoot, '.env.example');
  const before = exists ? fs.readFileSync(file, 'utf8') : fs.existsSync(example) ? fs.readFileSync(example, 'utf8') : '';
  const after = applyEnvKeys(before, values);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, after, { mode: exists ? fs.statSync(file).mode & 0o777 : 0o600 });
  fs.renameSync(tmp, file);
  return { file, created: !exists };
}
