/**
 * 14단계: 키 설정 창구 — 화면의 [키 설정] 에서 Gemini·카카오 키를 넣으면
 *   ① field-archive/.env 에 적고 ② 켜져 있는 서버에 바로 적용하고 ③ Gemini 키는 Google 에 실제로 물어봐서 결과를 돌려준다.
 * 키 전체는 절대 돌려주지 않는다 (가린 모양만). 이 컴퓨터(127.0.0.1)에서 연 화면만 바꿀 수 있다.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { GeminiProvider } from '../ai/gemini';
import { cleanKey, KEY_NAMES, KeyFormatError, type KeyName, maskKey, writeEnvKeys } from '../env-file';
import { type AppContext, UserError } from './context';

const LOOPBACK_IP = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOOPBACK_HOST = new Set(['localhost', '127.0.0.1', '[::1]']);

/** 이 컴퓨터에서 연 화면이 보낸 요청인지 (다른 사이트·다른 컴퓨터에서 키를 바꾸지 못하게) */
export function isLocalRequest(req: Pick<FastifyRequest, 'ip' | 'headers'>): boolean {
  if (!LOOPBACK_IP.has(req.ip)) return false;
  const origin = req.headers.origin;
  if (!origin) return true; // 같은 화면의 fetch(GET 이 아닌 요청)는 보통 Origin 을 붙이지만, 터미널 curl 은 없음
  try {
    return LOOPBACK_HOST.has(new URL(origin).hostname);
  } catch {
    return false;
  }
}

/** 카카오 개발자 콘솔 → 플랫폼 → Web 사이트 도메인에 넣을 주소 */
export function kakaoOrigins(port: number, extra?: string | null): string[] {
  const list = [`http://localhost:${port}`, `http://127.0.0.1:${port}`];
  if (extra && /^https?:\/\/[^/]+$/.test(extra) && !list.includes(extra)) list.push(extra);
  return list;
}

export interface KeysView {
  gemini: { set: boolean; masked: string; model: string };
  kakao: { set: boolean; masked: string };
  /** 키가 저장되는 파일 */
  envFile: string;
  /** 터미널에서 직접 지정해 .env 보다 우선하는 이름 (있으면 다음에 켤 때 .env 값이 무시된다) */
  shellOverrides: KeyName[];
  /** 카카오 콘솔에 등록할 사이트 도메인 */
  kakaoOrigins: string[];
}

export interface GeminiCheck {
  ok: boolean;
  message: string;
}

export function settingsRoutes(app: FastifyInstance, ctx: AppContext, envRoot: string) {
  const view = (req: FastifyRequest): KeysView => ({
    gemini: { set: !!ctx.config.gemini.apiKey, masked: maskKey(ctx.config.gemini.apiKey), model: ctx.config.gemini.model },
    kakao: { set: !!ctx.config.kakao.jsKey, masked: maskKey(ctx.config.kakao.jsKey) },
    envFile: `${envRoot.replace(/\/+$/, '')}/.env`,
    shellOverrides: KEY_NAMES.filter((n) => !!process.env[n]?.trim()),
    kakaoOrigins: kakaoOrigins(ctx.config.port, req.headers.host ? `http://${req.headers.host}` : null),
  });

  const checkGemini = async (): Promise<GeminiCheck | null> => {
    const p = ctx.provider;
    if (!(p instanceof GeminiProvider)) return null;
    const r = await p.client.check(AbortSignal.timeout(20_000)).catch((err: Error) => ({ ok: false as const, message: err.message }));
    if (r.ok) p.client.lastError = null;
    return r.ok ? { ok: true, message: `연결됨 — ${r.displayName ?? p.model}` } : { ok: false, message: r.message };
  };

  app.get('/api/settings/keys', async (req) => view(req));

  /** 지금 키로 Gemini 연결만 다시 확인 */
  app.post('/api/settings/keys/check', async (req) => {
    if (!isLocalRequest(req)) throw new UserError('키 설정은 이 컴퓨터에서 연 화면에서만 할 수 있습니다', 403);
    const gemini = await checkGemini();
    if (gemini?.ok) ctx.queue.wake();
    return { ...view(req), gemini_check: gemini };
  });

  app.post<{ Body: Partial<Record<KeyName, unknown>> }>('/api/settings/keys', async (req) => {
    if (!isLocalRequest(req)) throw new UserError('키 설정은 이 컴퓨터에서 연 화면에서만 할 수 있습니다', 403);
    const body = req.body ?? {};
    const values: Partial<Record<KeyName, string>> = {};
    try {
      for (const name of KEY_NAMES) {
        const raw = body[name];
        if (raw === undefined || raw === null) continue;
        if (typeof raw !== 'string') throw new KeyFormatError('키는 글자로 보내 주세요');
        values[name] = cleanKey(name, raw);
      }
    } catch (err) {
      if (err instanceof KeyFormatError) throw new UserError(err.message);
      throw err;
    }
    if (!Object.keys(values).length) throw new UserError('바꿀 키가 없습니다');

    let saved: { file: string; created: boolean };
    try {
      saved = writeEnvKeys(envRoot, values);
    } catch (err) {
      throw new UserError(`.env 파일에 쓰지 못했습니다 (${(err as Error).message}). field-archive 폴더 권한을 확인해 주세요`, 500);
    }

    // 켜져 있는 서버에 바로 적용 — 껐다 켜지 않아도 된다
    if (values.GEMINI_API_KEY !== undefined) {
      ctx.config.gemini.apiKey = values.GEMINI_API_KEY;
      ctx.provider.reconfigure?.({ apiKey: values.GEMINI_API_KEY });
    }
    if (values.VITE_KAKAO_JS_KEY !== undefined) ctx.config.kakao.jsKey = values.VITE_KAKAO_JS_KEY;

    const gemini = values.GEMINI_API_KEY !== undefined && values.GEMINI_API_KEY ? await checkGemini() : null;
    // 멈춰 있던 분석 대기열을 바로 깨운다 (키가 맞으면 이어서 분석)
    ctx.queue.wake();
    ctx.bus.emit({ type: 'settings-changed', keys: Object.keys(values) as KeyName[] });
    return { ...view(req), saved: { file: saved.file, created: saved.created, keys: Object.keys(values) }, gemini_check: gemini };
  });
}
