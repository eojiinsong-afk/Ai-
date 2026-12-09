/**
 * Google Gemini 연결 (무료 키) — 14단계부터 유일한 분석 엔진. 사진·음성이 Google 로 전송된다.
 * 키는 .env 의 GEMINI_API_KEY. 화면의 [키 설정] 으로 바꾸면 껐다 켜지 않아도 바로 새 키를 쓴다 (reconfigure).
 * 키가 없거나 틀리면 'no_key' 오류 → 분석 대기열은 사진을 실패로 쌓지 않고 멈춰 기다린다.
 * 무료 한도(분당 요청 수)를 넘으면 429 가 오는데, 그때는 서버가 알려 준 시간만큼 기다렸다가 다시 보낸다.
 */
import { AnalysisError } from './errors';
import type { ProviderStatus, VisionProvider, VisionRequest, VisionResponse } from './provider';

export type GeminiPart = { text: string } | { inlineData: { mimeType: string; data: string } };

export interface GeminiOptions {
  apiKey: string;
  model: string;
  baseUrl: string;
  timeoutMs: number;
  temperature?: number;
  /** 429 때 다시 보내는 횟수 */
  maxRetries?: number;
  /** 시험용: 기다리기 */
  sleep?: (ms: number) => Promise<void>;
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** 429 응답에서 기다릴 시간(ms): RetryInfo.retryDelay("37s") → Retry-After 헤더 → 지수 대기 */
export function retryDelayMs(body: unknown, retryAfter: string | null, attempt: number): number {
  const details = (body as { error?: { details?: Array<Record<string, unknown>> } })?.error?.details ?? [];
  for (const d of details) {
    const v = d.retryDelay;
    if (typeof v === 'string') {
      const m = /^([\d.]+)s$/.exec(v);
      if (m) return Math.min(65_000, Math.ceil(Number(m[1]) * 1000) + 500);
    }
  }
  const ra = Number(retryAfter);
  if (Number.isFinite(ra) && ra > 0) return Math.min(65_000, ra * 1000);
  return Math.min(60_000, 4000 * 2 ** attempt);
}

/** JSON 만 꺼낸다 (```json … ``` 으로 감싸 오는 경우 대비) */
export function stripJsonFence(text: string): string {
  const t = text.trim();
  const m = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(t);
  return m ? m[1]! : t;
}

/** 키가 없을 때 보여 주는 문장 */
export const NO_KEY_MESSAGE = 'Gemini API 키가 없습니다 — 아래 상태 줄의 [키 설정] 에서 넣어 주세요 (또는 터미널에서 npm run keys)';

export class GeminiClient {
  /** 마지막 요청이 실패했다면 그 오류 문장 (성공하면 지운다) — 화면 엔진 배지에 그대로 보여 준다 */
  lastError: { message: string; at: string } | null = null;

  constructor(private readonly o: GeminiOptions) {}

  get model() {
    return this.o.model;
  }

  get hasKey() {
    return !!this.o.apiKey.trim();
  }

  /** 키·모델 이름 확인 (모델 정보 한 번 읽기). 실패하면 Google 이 준 문장 그대로 */
  async check(signal?: AbortSignal): Promise<{ ok: true; displayName: string | null } | { ok: false; message: string }> {
    if (!this.hasKey) return { ok: false, message: NO_KEY_MESSAGE };
    const url = `${this.o.baseUrl}/v1beta/models/${encodeURIComponent(this.o.model)}`;
    try {
      const res = await fetch(url, { headers: { 'x-goog-api-key': this.o.apiKey }, signal: signal ?? AbortSignal.timeout(15_000) });
      const json = (await res.json().catch(() => null)) as Record<string, any> | null;
      if (res.ok) {
        this.lastError = null;
        return { ok: true, displayName: json?.displayName ?? null };
      }
      const msg = json?.error?.message ?? `HTTP ${res.status}`;
      const message =
        res.status === 404
          ? `Gemini 모델 '${this.o.model}' 을 찾을 수 없습니다 (.env 의 GEMINI_MODEL 확인): ${msg}`
          : res.status === 400 || res.status === 401 || res.status === 403
            ? `Gemini 키가 올바르지 않습니다 ([키 설정] 에서 다시 넣어 주세요): ${msg}`
            : `Gemini 확인 실패 (HTTP ${res.status}): ${msg}`;
      this.lastError = { message, at: new Date().toISOString() };
      return { ok: false, message };
    } catch (err) {
      const message = `Gemini 에 연결하지 못했습니다 (인터넷 연결 확인): ${(err as Error).message}`;
      this.lastError = { message, at: new Date().toISOString() };
      return { ok: false, message };
    }
  }

  /** generate 를 감싸 실패 문장을 기억한다 */
  async generate(system: string, parts: GeminiPart[], opts: { signal?: AbortSignal; maxOutputTokens?: number } = {}) {
    try {
      const r = await this.generateRaw(system, parts, opts);
      this.lastError = null;
      return r;
    } catch (err) {
      if (!opts.signal?.aborted) this.lastError = { message: (err as Error).message, at: new Date().toISOString() };
      throw err;
    }
  }

  /** 여러 조각(글·사진·음성)을 한 번에 보내 JSON 답을 받는다 */
  private async generateRaw(system: string, parts: GeminiPart[], opts: { signal?: AbortSignal; maxOutputTokens?: number } = {}): Promise<{ text: string; ms: number; inTokens: number | null; outTokens: number | null }> {
    if (!this.hasKey) throw new AnalysisError('no_key', NO_KEY_MESSAGE);
    const url = `${this.o.baseUrl}/v1beta/models/${encodeURIComponent(this.o.model)}:generateContent`;
    const body = JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts }],
      generationConfig: { responseMimeType: 'application/json', temperature: this.o.temperature ?? 0.2, ...(opts.maxOutputTokens ? { maxOutputTokens: opts.maxOutputTokens } : {}) },
    });
    const sleep = this.o.sleep ?? wait;
    const retries = this.o.maxRetries ?? 4;
    const t0 = Date.now();
    for (let attempt = 0; ; attempt++) {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), this.o.timeoutMs);
      const onAbort = () => ac.abort();
      opts.signal?.addEventListener('abort', onAbort);
      let res: Response;
      try {
        res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': this.o.apiKey }, body, signal: ac.signal });
      } catch (err) {
        if (opts.signal?.aborted) throw err;
        if (ac.signal.aborted) throw new AnalysisError('timeout', `Gemini 응답이 ${Math.round(this.o.timeoutMs / 1000)}초 안에 오지 않았습니다`);
        throw new AnalysisError('provider_error', `Gemini 에 연결하지 못했습니다 (인터넷 연결 확인): ${(err as Error).message}`);
      } finally {
        clearTimeout(timer);
        opts.signal?.removeEventListener('abort', onAbort);
      }
      const json = (await res.json().catch(() => null)) as Record<string, any> | null;
      if (res.status === 429 || res.status === 503) {
        if (attempt >= retries) throw new AnalysisError('provider_error', `Gemini 무료 한도에 걸렸습니다 (${res.status}). 1~2분 뒤 다시 시도해 주세요`);
        const ms = retryDelayMs(json, res.headers.get('retry-after'), attempt);
        console.warn(`[gemini] ${res.status} — ${Math.round(ms / 1000)}초 기다렸다가 다시 보냅니다 (${attempt + 1}/${retries})`);
        await sleep(ms);
        continue;
      }
      if (!res.ok) {
        const msg = json?.error?.message ?? `HTTP ${res.status}`;
        const keyBad = (res.status === 400 && /api key/i.test(msg)) || res.status === 401 || res.status === 403;
        if (keyBad) throw new AnalysisError('no_key', `Gemini 키가 올바르지 않습니다 ([키 설정] 에서 다시 넣어 주세요): ${msg}`);
        if (res.status === 404) throw new AnalysisError('model_missing', `Gemini 모델 '${this.o.model}' 을 찾을 수 없습니다 (.env 의 GEMINI_MODEL 확인): ${msg}`);
        throw new AnalysisError('provider_error', `Gemini 오류 (HTTP ${res.status}): ${msg}`);
      }
      const cand = json?.candidates?.[0];
      const text = (cand?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? '').join('');
      if (!text) throw new AnalysisError('parse_error', `Gemini 가 빈 답을 보냈습니다 (${cand?.finishReason ?? json?.promptFeedback?.blockReason ?? 'UNKNOWN'})`);
      const u = json?.usageMetadata ?? {};
      return { text: stripJsonFence(text), ms: Date.now() - t0, inTokens: u.promptTokenCount ?? null, outTokens: u.candidatesTokenCount ?? null };
    }
  }
}

/** 사진 한 장 분석(기존 대기열)을 Gemini 로 — VisionProvider 모양 그대로 */
export class GeminiProvider implements VisionProvider {
  readonly name = 'gemini';
  private o: GeminiOptions;
  private _client: GeminiClient;
  constructor(o: GeminiOptions) {
    this.o = o;
    this._client = new GeminiClient(o);
  }
  get client(): GeminiClient {
    return this._client;
  }
  get model() {
    return this.o.model;
  }
  get hasKey() {
    return this._client.hasKey;
  }

  /** 새 키·모델로 갈아 끼운다 (껐다 켜지 않아도 다음 요청부터 새 키) */
  reconfigure(patch: { apiKey?: string; model?: string }) {
    this.o = { ...this.o, ...(patch.apiKey !== undefined ? { apiKey: patch.apiKey.trim() } : {}), ...(patch.model ? { model: patch.model.trim() } : {}) };
    this._client = new GeminiClient(this.o);
  }

  async analyze(req: VisionRequest, signal?: AbortSignal): Promise<VisionResponse> {
    const user = `${req.user}\n\n답은 아래 JSON Schema 를 따르는 JSON 하나만:\n${JSON.stringify(req.schema)}`;
    const r = await this.client.generate(req.system, [{ inlineData: { mimeType: 'image/jpeg', data: req.imageBase64 } }, { text: user }], { signal });
    req.onText?.(r.text, 'answer');
    return { text: r.text, stats: { totalMs: r.ms, loadMs: 0, promptTokens: r.inTokens, outputTokens: r.outTokens, doneReason: 'stop' } };
  }

  async status(): Promise<ProviderStatus> {
    if (!this.hasKey) return { state: 'no_key', message: NO_KEY_MESSAGE, model: this.o.model, version: null, loaded: false, loadedUntil: null };
    const e = this.client.lastError;
    if (e) return { state: 'error', message: e.message, model: this.o.model, version: null, loaded: false, loadedUntil: null };
    return { state: 'ready', message: `ENGINE: GEMINI · ${this.o.model}`, model: this.o.model, version: null, loaded: true, loadedUntil: null };
  }

  /** 시작할 때 키·모델 이름을 한 번 확인한다 (틀리면 정확한 Google 오류 문장으로 실패) */
  async warmup(): Promise<number> {
    const t0 = Date.now();
    const r = await this.client.check();
    if (!r.ok) throw new Error(r.message);
    return Date.now() - t0;
  }
}
