import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

/** field-archive 폴더의 절대 경로 (실행 위치와 무관하게 고정) */
export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** '.env' 의 true/false 문자열을 불리언으로 */
const bool = (fallback: boolean) =>
  z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (v === undefined || v.trim() === '') return fallback;
      const s = v.trim().toLowerCase();
      if (['true', '1', 'yes', 'on'].includes(s)) return true;
      if (['false', '0', 'no', 'off'].includes(s)) return false;
      ctx.addIssue({ code: 'custom', message: `true 또는 false 로 적어 주세요 (현재: "${v}")` });
      return z.NEVER;
    });

/** 정수 (범위 검사 포함) */
const int = (fallback: number, min: number, max: number) =>
  z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (v === undefined || v.trim() === '') return fallback;
      const n = Number(v);
      if (!Number.isInteger(n) || n < min || n > max) {
        ctx.addIssue({ code: 'custom', message: `${min}~${max} 사이의 정수로 적어 주세요 (현재: "${v}")` });
        return z.NEVER;
      }
      return n;
    });

const num = (fallback: number, min: number, max: number) =>
  z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (v === undefined || v.trim() === '') return fallback;
      const n = Number(v);
      if (!Number.isFinite(n) || n < min || n > max) {
        ctx.addIssue({ code: 'custom', message: `${min}~${max} 사이의 숫자로 적어 주세요 (현재: "${v}")` });
        return z.NEVER;
      }
      return n;
    });

const str = (fallback: string) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v.trim() === '' ? fallback : v.trim()));

const choice = <T extends string>(fallback: T, options: readonly T[]) =>
  z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (v === undefined || v.trim() === '') return fallback;
      const s = v.trim() as T;
      if (!options.includes(s)) {
        ctx.addIssue({ code: 'custom', message: `${options.join(' | ')} 중 하나로 적어 주세요 (현재: "${v}")` });
        return z.NEVER;
      }
      return s;
    });

/** ':cloud' 계열 모델은 외부 서버로 사진을 보내므로 사용 금지 */
export function isCloudModel(model: string): boolean {
  return /(^|[:\-])cloud($|[\-:])/i.test(model.trim());
}

const envSchema = z.object({
  HOST: str('127.0.0.1'),
  PORT: int(4310, 1, 65535),
  DATA_DIR: str('./data'),

  AI_PROVIDER: choice('ollama', ['ollama'] as const),
  OLLAMA_HOST: str('http://localhost:11434').pipe(
    z.string().url({ message: 'http://localhost:11434 같은 주소 형식으로 적어 주세요' }),
  ),
  OLLAMA_MODEL: str('qwen3-vl:2b-instruct').refine((m) => !isCloudModel(m), {
    message: "':cloud' 모델은 사진이 외부로 전송되므로 사용할 수 없습니다. 로컬 모델 이름을 적어 주세요",
  }),
  OLLAMA_KEEP_ALIVE: str('30m'),
  OLLAMA_NUM_CTX: int(8192, 2048, 262144),
  OLLAMA_REPEAT_PENALTY: num(1.1, 0, 2),
  OLLAMA_TEMPERATURE: num(0.2, 0, 2),
  OLLAMA_THINK: bool(false),
  OLLAMA_TIMEOUT_MS: int(120_000, 5_000, 1_800_000),
  AI_WARMUP_ON_START: bool(true),
  AI_NUM_PREDICT: int(512, 64, 32768),
  AI_NUM_PREDICT_TEXT: int(1536, 64, 32768),
  AI_REPETITION_GUARD: bool(true),

  ANALYZE_MAX_PX: int(1024, 256, 4096),
  ANALYZE_MAX_PX_TEXT: int(1280, 256, 4096),
  STORE_MAX_PX: int(2560, 512, 8192),
  THUMB_PX: int(480, 64, 2048),
  WEBP_QUALITY: int(82, 1, 100),
  HEIC_DECODER: choice('auto', ['auto', 'sips', 'libheif'] as const),

  PAIRING_WINDOW_SEC: int(120, 1, 3600),

  VITE_KAKAO_JS_KEY: str(''),
  KAKAO_REST_KEY: str(''),
  PDF_AUTHOR: str('Eojin SONG'),
  GEMINI_API_KEY: str(''),
  GEMINI_MODEL: str('gemini-2.5-flash'),
  GEMINI_BASE_URL: str('https://generativelanguage.googleapis.com'),
  /** AirDrop 접수: 받은 파일이 들어오는 폴더 (비우면 ~/Downloads) */
  INTAKE_DIR: str(''),
  INTAKE_MINUTES: int(10, 1, 1440),
});

export type RawEnv = z.output<typeof envSchema>;

export interface AppConfig {
  host: string;
  port: number;
  /** 절대 경로 */
  dataDir: string;
  ai: {
    provider: 'ollama';
    ollamaHost: string;
    model: string;
    keepAlive: string;
    numCtx: number;
    temperature: number;
    think: boolean;
    timeoutMs: number;
    warmupOnStart: boolean;
    /** 답 길이 상한 (토큰): 건축 / 전시 */
    numPredict: { 건축: number; 전시: number };
    /** 말 반복 감지기 */
    repetitionGuard: boolean;
    /** 반복 억제값 (null = 보내지 않음) */
    repeatPenalty: number | null;
  };
  image: {
    analyzeMaxPx: number;
    analyzeMaxPxText: number;
    storeMaxPx: number;
    thumbPx: number;
    webpQuality: number;
    heicDecoder: 'auto' | 'sips' | 'libheif';
  };
  pairingWindowSec: number;
  /** GEMINI_API_KEY 가 있으면 Ollama 대신 Gemini 를 쓴다 */
  gemini: { apiKey: string; model: string; baseUrl: string };
  intake: { dir: string; minutes: number };
  kakao: { jsKey: string; restKey: string };
  pdfAuthor: string;
}

export class ConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(`설정(.env)에 문제가 있습니다:\n${problems.map((p) => `  • ${p}`).join('\n')}`);
    this.name = 'ConfigError';
  }
}

/** 환경 변수 묶음을 검사해 설정 객체로 만든다. 문제가 있으면 한국어로 모아서 알려 준다. */
export function parseConfig(env: Record<string, string | undefined>, projectRoot = PROJECT_ROOT): AppConfig {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `${i.path.join('.') || '(전체)'}: ${i.message}`);
    throw new ConfigError(problems);
  }
  const e = result.data;
  return {
    host: e.HOST,
    port: e.PORT,
    dataDir: path.resolve(projectRoot, e.DATA_DIR),
    ai: {
      provider: e.AI_PROVIDER,
      ollamaHost: e.OLLAMA_HOST.replace(/\/+$/, ''),
      model: e.OLLAMA_MODEL,
      keepAlive: e.OLLAMA_KEEP_ALIVE,
      numCtx: e.OLLAMA_NUM_CTX,
      temperature: e.OLLAMA_TEMPERATURE,
      think: e.OLLAMA_THINK,
      timeoutMs: e.OLLAMA_TIMEOUT_MS,
      warmupOnStart: e.AI_WARMUP_ON_START,
      numPredict: { 건축: e.AI_NUM_PREDICT, 전시: e.AI_NUM_PREDICT_TEXT },
      repetitionGuard: e.AI_REPETITION_GUARD,
      repeatPenalty: e.OLLAMA_REPEAT_PENALTY > 0 ? e.OLLAMA_REPEAT_PENALTY : null,
    },
    image: {
      analyzeMaxPx: e.ANALYZE_MAX_PX,
      analyzeMaxPxText: e.ANALYZE_MAX_PX_TEXT,
      storeMaxPx: e.STORE_MAX_PX,
      thumbPx: e.THUMB_PX,
      webpQuality: e.WEBP_QUALITY,
      heicDecoder: e.HEIC_DECODER,
    },
    pairingWindowSec: e.PAIRING_WINDOW_SEC,
    gemini: { apiKey: e.GEMINI_API_KEY.trim(), model: e.GEMINI_MODEL.trim() || 'gemini-2.5-flash', baseUrl: e.GEMINI_BASE_URL.replace(/\/+$/, '') },
    intake: { dir: e.INTAKE_DIR ? path.resolve(e.INTAKE_DIR.replace(/^~(?=$|\/)/, os.homedir())) : path.join(os.homedir(), 'Downloads'), minutes: e.INTAKE_MINUTES },
    kakao: { jsKey: e.VITE_KAKAO_JS_KEY, restKey: e.KAKAO_REST_KEY },
    pdfAuthor: e.PDF_AUTHOR,
  };
}

/** field-archive/.env 를 읽고(없으면 기본값) 설정을 돌려준다. */
export function loadConfig(projectRoot = PROJECT_ROOT): AppConfig {
  const fileVars: Record<string, string> = {};
  dotenv.config({ path: path.join(projectRoot, '.env'), processEnv: fileVars, quiet: true });
  // 터미널에서 직접 지정한 값이 .env 보다 우선
  return parseConfig({ ...fileVars, ...process.env }, projectRoot);
}
