/**
 * Ollama 연결 — 내 맥의 Ollama 에 직접 요청한다 (http://localhost:11434).
 *  - 답을 조금씩 받는다(stream). 그래서 실패해도 끊기기 직전까지 AI 가 쓴 글이 남고,
 *    말 반복이 보이면 그 자리에서 끊을 수 있다.
 *  - 생각 기능이 없는 모델(instruct)에는 생각 신호를 보내지 않는다.
 *  - 예열: 모델을 30분 동안 메모리에 올려 두어 첫 분석 지연을 없앤다
 */
import { isCloudModel } from '../config';
import { AnalysisError } from './errors';
import type { ProviderStatus, VisionProvider, VisionRequest, VisionResponse, VisionStats } from './provider';
import { REPETITION_LABEL, RepetitionDetector, type RepetitionHit } from './repetition';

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
/** 이보다 느리게 쓰면 '너무 느림'(메모리 부족 의심)으로 본다 (초당 토큰) */
export const SLOW_TOKENS_PER_SEC = 3;
const nsToMs = (ns: unknown) => (typeof ns === 'number' && Number.isFinite(ns) ? Math.round(ns / 1e6) : null);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const secText = (ms: number) => (ms >= 1000 ? String(Math.round(ms / 1000)) : (ms / 1000).toFixed(1));

function isConnectionError(err: unknown): boolean {
  const e = err as { name?: string; message?: string; cause?: { code?: string } };
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return false;
  const code = e?.cause?.code ?? '';
  return ['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EHOSTUNREACH', 'UND_ERR_SOCKET'].includes(code) || /fetch failed|terminated|other side closed/i.test(e?.message ?? '');
}

/** 양식에서 글자 수 상한(maxLength)을 뺀다 — Ollama 가 이해하지 못할 때를 위한 대비 */
function stripMaxLength(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stripMaxLength);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'maxLength').map(([k, x]) => [k, stripMaxLength(x)]));
  }
  return v;
}

/** 줄마다 JSON 하나씩 오는 답을 차례로 읽는다 */
async function* readLines(body: ReadableStream<Uint8Array>): AsyncGenerator<Record<string, unknown>> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line) yield JSON.parse(line) as Record<string, unknown>;
      }
    }
    buf += decoder.decode();
    if (buf.trim()) yield JSON.parse(buf.trim()) as Record<string, unknown>;
  } finally {
    reader.cancel().catch(() => {});
  }
}

export interface StreamProgress {
  content: string;
  thinking: string;
  tokens: number;
  firstTokenAt: number | null;
}

/**
 * 시간 초과 때 지금까지의 상황으로 원인을 나눈다.
 *  - 첫 글자도 없음 → 사진을 읽는 단계에서 멈춤
 *  - 글을 아주 느리게 씀 → '너무 느림' (메모리 부족 의심)
 *  - 생각 글만 씀 → 생각하는 모델이 답을 시작하지 못함
 *  - 그 밖 → 답을 다 쓰지 못함 (몇 자 쓰는 중이었는지)
 */
export function describeTimeout(p: StreamProgress, t: { started: number; now: number; timeoutMs: number }): AnalysisError {
  const trace = { partial: p.content, thinking: p.thinking };
  const limit = secText(t.timeoutMs);
  if (p.tokens === 0) {
    return new AnalysisError('timeout', `${limit}초 안에 답이 없었습니다 (첫 글자도 나오지 않음 — 사진을 읽는 단계에서 멈춤)`, trace);
  }
  const genSec = (t.now - (p.firstTokenAt ?? t.started)) / 1000;
  const rate = genSec > 0 ? p.tokens / genSec : p.tokens;
  const rateText = rate.toFixed(1);
  if (genSec >= 5 && rate < SLOW_TOKENS_PER_SEC) {
    return new AnalysisError('slow', `초당 ${rateText}토큰으로 아주 느리게 쓰다가 ${limit}초에 끊겼습니다 (메모리 부족 의심)`, trace);
  }
  if (!p.content && p.thinking) {
    return new AnalysisError('timeout', `${limit}초 동안 생각 글만 ${p.thinking.length}자 쓰고 답은 시작하지 못했습니다`, trace);
  }
  return new AnalysisError('timeout', `${limit}초 안에 답을 끝내지 못했습니다 (${p.content.length}자 쓰는 중, 초당 ${rateText}토큰)`, trace);
}

export class OllamaProvider implements VisionProvider {
  readonly name = 'ollama';
  readonly model: string;
  private readonly opts: OllamaOptions;
  private readonly fetchImpl: typeof fetch;
  /** 모델이 생각 모드를 모르는 경우, think 칸을 빼고 보낸다 */
  private sendThink = true;
  private capabilitiesChecked = false;
  /** Ollama 가 글자 수 상한을 이해하지 못하면 빼고 보낸다 */
  private stripLengths = false;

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
    if (e?.name === 'TimeoutError') return new AnalysisError('timeout', `${secText(timeoutMs)}초 안에 답이 없었습니다`);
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

  /** 모델이 생각 기능을 갖고 있는지 한 번만 확인한다 (모르면 지금처럼 보냄) */
  private async checkCapabilities(signal?: AbortSignal): Promise<void> {
    if (this.capabilitiesChecked) return;
    this.capabilitiesChecked = true;
    try {
      const res = await this.post('/api/show', { model: this.model }, STATUS_TIMEOUT_MS, signal);
      if (!res.ok) return;
      const caps = ((await res.json()) as { capabilities?: unknown }).capabilities;
      if (Array.isArray(caps) && caps.length > 0 && !caps.includes('thinking')) this.sendThink = false;
    } catch {
      /* 확인하지 못해도 분석은 그대로 진행 */
    }
  }

  private chatBody(req: VisionRequest) {
    const s = req.settings ?? {};
    const options: Record<string, number> = {
      num_ctx: s.numCtx ?? this.opts.numCtx,
      temperature: s.temperature ?? this.opts.temperature,
    };
    if (s.numPredict) options.num_predict = s.numPredict;
    if (s.repeatPenalty) options.repeat_penalty = s.repeatPenalty;
    return {
      model: this.model,
      stream: true,
      keep_alive: this.opts.keepAlive,
      ...(this.sendThink ? { think: this.opts.think } : {}),
      format: this.stripLengths ? stripMaxLength(req.schema) : req.schema,
      options,
      messages: [
        { role: 'system', content: req.system },
        { role: 'user', content: req.user, images: [req.imageBase64] },
      ],
    };
  }

  private stoppedError(kind: 'timeout' | 'aborted', p: StreamProgress, started: number): AnalysisError {
    if (kind === 'aborted') return new AnalysisError('timeout', '요청이 중단되었습니다', { partial: p.content, thinking: p.thinking });
    return describeTimeout(p, { started, now: Date.now(), timeoutMs: this.opts.timeoutMs });
  }

  async analyze(req: VisionRequest, signal?: AbortSignal): Promise<VisionResponse> {
    await this.checkCapabilities(signal);
    const started = Date.now();
    const timeout = AbortSignal.timeout(this.opts.timeoutMs);
    const stopper = new AbortController();
    const combined = AbortSignal.any([timeout, stopper.signal, ...(signal ? [signal] : [])]);

    const send = async () => {
      try {
        return await this.fetchImpl(`${this.opts.host}/api/chat`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(this.chatBody(req)),
          signal: combined,
        });
      } catch (err) {
        if (timeout.aborted) throw this.stoppedError('timeout', { content: '', thinking: '', tokens: 0, firstTokenAt: null }, started);
        throw this.toError(err, this.opts.timeoutMs);
      }
    };

    let res = await send();
    if (res.status === 400) {
      const err = await res.clone().text();
      if (this.sendThink && /think/i.test(err)) {
        // 생각 모드를 모르는 모델: think 칸 없이 다시
        this.sendThink = false;
        res = await send();
      } else if (!this.stripLengths && /format|schema|grammar/i.test(err)) {
        this.stripLengths = true;
        res = await send();
      }
    }
    if (!res.ok) throw await this.httpError(res);
    if (!res.body) throw new AnalysisError('provider_error', 'Ollama 응답이 비어 있습니다');

    const p: StreamProgress = { content: '', thinking: '', tokens: 0, firstTokenAt: null };
    const guard = req.repetitionGuard
      ? { answer: new RepetitionDetector({ fieldAware: true }), thinking: new RepetitionDetector() }
      : null;
    let hit: RepetitionHit | null = null;
    let final: Record<string, unknown> | null = null;

    try {
      for await (const data of readLines(res.body)) {
        if (typeof data.error === 'string') throw new AnalysisError('provider_error', data.error, { partial: p.content, thinking: p.thinking });
        const msg = data.message as { content?: unknown; thinking?: unknown } | undefined;
        const c = typeof msg?.content === 'string' ? msg.content : '';
        const t = typeof msg?.thinking === 'string' ? msg.thinking : '';
        if (c || t) {
          p.tokens++;
          p.firstTokenAt ??= Date.now();
        }
        if (t) {
          p.thinking += t;
          req.onText?.(t, 'thinking');
          hit = guard?.thinking.push(t) ?? null;
        }
        if (c && !hit) {
          p.content += c;
          req.onText?.(c, 'answer');
          hit = guard?.answer.push(c) ?? null;
        }
        if (hit) break;
        if (data.done) final = data;
      }
    } catch (err) {
      if (err instanceof AnalysisError) throw err;
      if (timeout.aborted) throw this.stoppedError('timeout', p, started);
      if (signal?.aborted) throw this.stoppedError('aborted', p, started);
      if (err instanceof SyntaxError) {
        throw new AnalysisError('parse_error', `Ollama 응답을 읽을 수 없습니다 (${err.message})`, { partial: p.content, thinking: p.thinking });
      }
      const e = this.toError(err, this.opts.timeoutMs);
      throw new AnalysisError(e.code, e.detail, { partial: p.content, thinking: p.thinking });
    }

    if (hit) {
      stopper.abort(); // 연결을 끊어 Ollama 도 쓰기를 멈추게 한다
      const where = p.content ? '' : ' (생각 글에서)';
      throw new AnalysisError(
        'repetition',
        `${REPETITION_LABEL[hit.kind]} 써서 ${secText(Date.now() - started)}초에 끊었습니다${where}: "${hit.sample}"`,
        { partial: p.content, thinking: p.thinking },
      );
    }

    const evalMs = nsToMs(final?.eval_duration);
    const outputTokens = num(final?.eval_count);
    const stats: VisionStats = {
      totalMs: nsToMs(final?.total_duration) ?? Date.now() - started,
      loadMs: nsToMs(final?.load_duration),
      promptTokens: num(final?.prompt_eval_count),
      outputTokens,
      promptMs: nsToMs(final?.prompt_eval_duration),
      evalMs,
      tokensPerSec: outputTokens !== null && evalMs ? Math.round((outputTokens / (evalMs / 1000)) * 10) / 10 : null,
      doneReason: typeof final?.done_reason === 'string' ? final.done_reason : null,
    };
    return { text: p.content, thinking: p.thinking, stats };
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
