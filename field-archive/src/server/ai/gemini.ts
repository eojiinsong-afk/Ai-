/**
 * 9단계: Google Gemini 연결 (무료 키).
 * .env 에 GEMINI_API_KEY 가 있으면 Ollama 대신 이것을 쓴다. 사진·음성이 Google 로 전송된다.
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

export class GeminiClient {
  constructor(private readonly o: GeminiOptions) {}

  get model() {
    return this.o.model;
  }

  /** 여러 조각(글·사진·음성)을 한 번에 보내 JSON 답을 받는다 */
  async generate(system: string, parts: GeminiPart[], opts: { signal?: AbortSignal; maxOutputTokens?: number } = {}): Promise<{ text: string; ms: number; inTokens: number | null; outTokens: number | null }> {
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
        const keyBad = res.status === 400 && /api key/i.test(msg);
        throw new AnalysisError('provider_error', keyBad || res.status === 403 ? `Gemini 키가 올바르지 않습니다 (.env 의 GEMINI_API_KEY 확인): ${msg}` : `Gemini 오류: ${msg}`);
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
  readonly client: GeminiClient;
  constructor(private readonly o: GeminiOptions) {
    this.client = new GeminiClient(o);
  }
  get model() {
    return this.o.model;
  }

  async analyze(req: VisionRequest, signal?: AbortSignal): Promise<VisionResponse> {
    const user = `${req.user}\n\n답은 아래 JSON Schema 를 따르는 JSON 하나만:\n${JSON.stringify(req.schema)}`;
    const r = await this.client.generate(req.system, [{ inlineData: { mimeType: 'image/jpeg', data: req.imageBase64 } }, { text: user }], { signal });
    req.onText?.(r.text, 'answer');
    return { text: r.text, stats: { totalMs: r.ms, loadMs: 0, promptTokens: r.inTokens, outputTokens: r.outTokens, doneReason: 'stop' } };
  }

  async status(): Promise<ProviderStatus> {
    return { state: 'ready', message: `GEMINI · ${this.o.model}`, model: this.o.model, version: null, loaded: true, loadedUntil: null };
  }

  async warmup(): Promise<number> {
    return 0;
  }
}
