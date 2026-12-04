/**
 * Ollama 연결 — 내 맥의 Ollama 에 직접 요청한다 (http://localhost:11434).
 *  - 생각 모드 끔, 답의 무작위성 낮게, 한 번에 답 받기(stream: false)
 *  - 예열: 모델을 30분 동안 메모리에 올려 두어 첫 분석 지연을 없앤다
 */
import { isCloudModel } from '../config';
import { AnalysisError } from './errors';
import type { ProviderStatus, VisionProvider, VisionRequest, VisionResponse } from './provider';

export interface OllamaOptions {
  host: string;
  model: string;
  keepAlive: string;
  numCtx: number;
  temperature: number;
  think: boolean;
  timeoutMs: number;
  fetch?: typeof fetch;
}

const STATUS_TIMEOUT_MS = 3000;
const nsToMs = (ns: unknown) => (typeof ns === 'number' && Number.isFinite(ns) ? Math.round(ns / 1e6) : null);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function isConnectionError(err: unknown): boolean {
  const e = err as { name?: string; message?: string; cause?: { code?: string } };
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return false;
  const code = e?.cause?.code ?? '';
  return ['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EHOSTUNREACH', 'UND_ERR_SOCKET'].includes(code) || /fetch failed/i.test(e?.message ?? '');
}

export class OllamaProvider implements VisionProvider {
  readonly name = 'ollama';
  readonly model: string;
  private readonly opts: OllamaOptions;
  private readonly fetchImpl: typeof fetch;
  /** 모델이 생각 모드를 모르는 경우, think 칸을 빼고 보낸다 */
  private sendThink = true;

  constructor(opts: OllamaOptions) {
    if (isCloudModel(opts.model)) {
      throw new AnalysisError('provider_error', `'${opts.model}' 은 사진이 외부로 전송되는 모델이라 사용할 수 없습니다`);
    }
    this.opts = { ...opts, host: opts.host.replace(/\/+$/, '') };
    this.model = opts.model;
    this.fetchImpl = opts.fetch ?? fetch;
  }

  private async post(path: string, body: unknown, timeoutMs: number, signal?: AbortSignal): Promise<Response> {
    const signals = [AbortSignal.timeout(timeoutMs)];
    if (signal) signals.push(signal);
    try {
      return await this.fetchImpl(`${this.opts.host}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.any(signals),
      });
    } catch (err) {
      throw this.toError(err, timeoutMs);
    }
  }

  private toError(err: unknown, timeoutMs: number): AnalysisError {
    if (err instanceof AnalysisError) return err;
    const e = err as { name?: string; message?: string };
    if (e?.name === 'TimeoutError') {
      const sec = timeoutMs >= 1000 ? String(Math.round(timeoutMs / 1000)) : (timeoutMs / 1000).toFixed(1);
      return new AnalysisError('timeout', `${sec}초 안에 답이 없었습니다`);
    }
    if (e?.name === 'AbortError') return new AnalysisError('timeout', '요청이 중단되었습니다');
    if (isConnectionError(err)) return new AnalysisError('ollama_unreachable', `${this.opts.host} 에 연결할 수 없습니다`);
    return new AnalysisError('provider_error', e?.message ?? String(err));
  }

  /** 오류 응답을 종류별로 */
  private async httpError(res: Response): Promise<AnalysisError> {
    let text = '';
    try {
      text = await res.text();
      const j = JSON.parse(text) as { error?: string };
      if (j.error) text = j.error;
    } catch {
      /* 글자 그대로 사용 */
    }
    if (res.status === 404 || /not found|try pulling/i.test(text)) {
      return new AnalysisError('model_missing', `'${this.model}' 모델이 없습니다. 터미널에서 ollama pull ${this.model} 를 실행해 주세요`);
    }
    return new AnalysisError('provider_error', `Ollama 오류 ${res.status}: ${text.slice(0, 200)}`);
  }

  private chatBody(req: VisionRequest) {
    return {
      model: this.model,
      stream: false,
      keep_alive: this.opts.keepAlive,
      ...(this.sendThink ? { think: this.opts.think } : {}),
      format: req.schema,
      options: { num_ctx: this.opts.numCtx, temperature: this.opts.temperature },
      messages: [
        { role: 'system', content: req.system },
        { role: 'user', content: req.user, images: [req.imageBase64] },
      ],
    };
  }

  async analyze(req: VisionRequest, signal?: AbortSignal): Promise<VisionResponse> {
    const started = Date.now();
    let res = await this.post('/api/chat', this.chatBody(req), this.opts.timeoutMs, signal);
    if (res.status === 400 && this.sendThink) {
      const err = await res.clone().text();
      if (/think/i.test(err)) {
        // 생각 모드를 모르는 모델: think 칸 없이 다시
        this.sendThink = false;
        res = await this.post('/api/chat', this.chatBody(req), this.opts.timeoutMs, signal);
      }
    }
    if (!res.ok) throw await this.httpError(res);

    let data: Record<string, unknown>;
    try {
      data = (await res.json()) as Record<string, unknown>;
    } catch (err) {
      throw new AnalysisError('parse_error', `Ollama 응답을 읽을 수 없습니다 (${(err as Error).message})`);
    }
    if (typeof data.error === 'string') throw new AnalysisError('provider_error', data.error);
    const message = data.message as { content?: unknown } | undefined;
    const text = typeof message?.content === 'string' ? message.content : '';
    return {
      text,
      stats: {
        totalMs: nsToMs(data.total_duration) ?? Date.now() - started,
        loadMs: nsToMs(data.load_duration),
        promptTokens: num(data.prompt_eval_count),
        outputTokens: num(data.eval_count),
      },
    };
  }

  async warmup(): Promise<number> {
    const started = Date.now();
    // 메시지 없이 보내면 모델을 메모리에 올리기만 한다
    const res = await this.post('/api/chat', { model: this.model, messages: [], keep_alive: this.opts.keepAlive }, this.opts.timeoutMs);
    if (!res.ok) throw await this.httpError(res);
    await res.text();
    return Date.now() - started;
  }

  async status(): Promise<ProviderStatus> {
    const base = { model: this.model, version: null, loaded: false, loadedUntil: null };
    const get = async (path: string) => {
      const res = await this.fetchImpl(`${this.opts.host}${path}`, { signal: AbortSignal.timeout(STATUS_TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as Record<string, unknown>;
    };
    let version: string | null;
    try {
      version = ((await get('/api/version')).version as string) ?? null;
    } catch {
      return { ...base, state: 'not_running', message: 'Ollama 꺼짐 — Ollama 앱을 실행해 주세요' };
    }
    try {
      const tags = (await get('/api/tags')).models as Array<{ name: string }> | undefined;
      const names = (tags ?? []).map((m) => m.name);
      const has = names.includes(this.model) || names.includes(`${this.model}:latest`);
      if (!has) {
        return { ...base, version, state: 'model_missing', message: `${this.model} 모델 없음 — ollama pull ${this.model}` };
      }
      const ps = (await get('/api/ps').catch(() => ({ models: [] }))).models as Array<{ name: string; model?: string; expires_at?: string }> | undefined;
      const running = (ps ?? []).find((m) => m.name === this.model || m.model === this.model || m.name === `${this.model}:latest`);
      if (running) {
        return { ...base, version, state: 'loaded', loaded: true, loadedUntil: running.expires_at ?? null, message: `${this.model} 예열됨` };
      }
      return { ...base, version, state: 'ready', message: `${this.model} 준비됨 (예열 전)` };
    } catch (err) {
      return { ...base, version, state: 'error', message: `Ollama 상태 확인 실패: ${(err as Error).message}` };
    }
  }
}
