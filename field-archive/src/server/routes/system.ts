/** 전체 창구: 상태·AI 예열·실패 재시도·검색·태그·단어장·실시간 소식 */
import type { FastifyInstance } from 'fastify';
import { engineInfo } from '../ai';
import { countByStatus, promoteExtraTag } from '../db/repo/photos';
import { searchPlates } from '../db/repo/plate-search';
import { searchPhotos, tagCounts } from '../db/repo/search';
import { retryFailed } from '../queue/retry';
import { DOMAINS, type Domain } from '../vocab/vocabulary';
import { type AppContext, UserError } from './context';

const asDomain = (v: unknown): Domain | undefined => (DOMAINS.includes(v as Domain) ? (v as Domain) : undefined);
const asList = (v: unknown): string[] =>
  (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []).map((s) => String(s).trim()).filter(Boolean);

export function systemRoutes(app: FastifyInstance, ctx: AppContext) {
  const { db, bus, queue, provider, vocabStore } = ctx;

  app.get('/api/state', async () => {
    const ai = await provider.status().catch((err: Error) => ({
      state: 'error' as const,
      message: err.message,
      model: provider.model,
      version: null,
      loaded: false,
      loadedUntil: null,
    }));
    return {
      ai,
      queue: { state: queue.state, pausedBecause: queue.pausedBecause, currentPhotoId: queue.currentPhotoId },
      counts: countByStatus(db),
    };
  });

  /**
   * 화면이 쓰는 설정 — 카카오 지도 JavaScript 키(브라우저용 키라 화면에 넘겨도 된다. 등록한 사이트 주소에서만 동작)와 분석 엔진.
   * aiReady: Gemini 가 응답할 수 있는 상태인지 (키가 있고 마지막 요청이 실패하지 않았으면 준비됨)
   * geminiKeySet / kakaoKeySet: 키가 들어 있는지 — 없으면 화면이 [키 설정] 창을 연다
   */
  app.get('/api/config', async () => {
    const engine = engineInfo(ctx.config);
    const st = await provider.status().catch((err: Error) => ({ state: 'error' as const, message: err.message }));
    return {
      kakaoJsKey: ctx.config.kakao.jsKey || '',
      aiProvider: engine.provider,
      aiModel: engine.model,
      aiReady: st.state === 'ready' || st.state === 'loaded',
      aiMessage: st.message,
      engineLabel: engine.label,
      geminiKeySet: engine.hasKey,
      kakaoKeySet: !!ctx.config.kakao.jsKey,
    };
  });

  app.post('/api/ai/warmup', async () => ({ ms: await provider.warmup() }));

  app.post<{ Body: { bookId?: string } }>('/api/ai/retry-failed', async (req) => ({ queued: retryFailed(db, queue, req.body?.bookId) }));

  app.get<{ Querystring: Record<string, string | string[] | undefined> }>('/api/search', async (req) => {
    const q = req.query;
    return searchPhotos(db, vocabStore.vocabulary, {
      q: typeof q.q === 'string' ? q.q : undefined,
      tags: asList(q.tags),
      domain: asDomain(q.domain),
      bookId: typeof q.bookId === 'string' && q.bookId ? q.bookId : undefined,
      limit: q.limit ? Number(q.limit) : undefined,
      offset: q.offset ? Number(q.offset) : undefined,
    });
  });

  // 17단계: 낱장 검색 — 키워드가 그 사진에 붙은 도판만
  app.get<{ Querystring: { q?: string; limit?: string } }>('/api/plates/search', async (req) =>
    searchPlates(db, vocabStore.vocabulary, typeof req.query.q === 'string' ? req.query.q : '', req.query.limit ? Number(req.query.limit) || 300 : 300),
  );

  app.get<{ Querystring: { domain?: string; bookId?: string } }>('/api/tags', async (req) => ({
    tags: tagCounts(db, { domain: asDomain(req.query.domain), bookId: req.query.bookId || undefined }),
  }));

  app.get('/api/vocab', async () => {
    const v = vocabStore.vocabulary;
    return { domains: v.data.domains, synonyms: v.data.synonyms };
  });

  /** 보조 태그를 단어장에 넣기 → 그 단어가 붙은 모든 사진에서 표준 태그로 올라간다 */
  app.post<{ Body: { word?: string; domain?: string; group?: string } }>('/api/vocab', async (req) => {
    const domain = asDomain(req.body?.domain);
    if (!domain) throw new UserError('분야(건축 또는 전시)를 골라 주세요');
    const result = vocabStore.addWord(req.body?.word ?? '', domain, req.body?.group);
    const promoted = promoteExtraTag(db, vocabStore.vocabulary, req.body?.word ?? '');
    if (promoted) bus.emit({ type: 'books-changed' });
    return { result, promoted };
  });

  /** 실시간 소식 (Server-Sent Events) */
  app.get('/api/events', (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write(`retry: 2000\n\n`);
    const send = (data: unknown) => res.write(`data: ${JSON.stringify(data)}\n\n`);
    send({ type: 'hello' });
    const offBus = bus.on(send);
    const keep = setInterval(() => res.write(`: keep-alive\n\n`), 15_000);
    const close = () => {
      clearInterval(keep);
      offBus();
    };
    req.raw.on('close', close);
    res.on('error', close);
  });
}
