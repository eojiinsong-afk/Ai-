/**
 * 8단계: 시연 저장·되돌리기 창구
 *   GET  /api/demo         저장본이 있는지 (화면의 RESET DEMO 버튼을 보일지)
 *   POST /api/demo/save    지금 상태를 저장본으로
 *   POST /api/demo/reset   저장본으로 되돌리기   { undo?: true } 면 직전 상태로 되살리기
 *
 * 되돌리는 동안 안전장치:
 *   1) 문을 닫는다 — 새로 들어오는 바꾸기 요청(사진 올리기·고치기·지우기)은 잠시 503
 *   2) 이미 처리 중이던 바꾸기 요청이 끝날 때까지 기다린다
 *   3) 분석 대기열을 멈춘다 — 분석 중이던 사진은 Ollama 요청을 끊고 '대기'로 돌린다
 *   4) 되돌린 뒤 대기열을 다시 켜고, 열린 화면들에 새로 고치라고 알린다
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { beforeResetInfo, resetFromSnapshot, saveSnapshot, snapshotInfo } from '../demo/snapshot';
import { type AppContext, UserError } from './context';

const WRITE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const inflight = Symbol('demoInflight');
type Tracked = FastifyRequest & { [inflight]?: boolean };

export interface DemoTimeouts {
  /** 처리 중인 요청을 기다리는 최대 시간 */
  drainMs?: number;
  /** 분석이 멈추기를 기다리는 최대 시간 */
  stopMs?: number;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function demoRoutes(app: FastifyInstance, ctx: AppContext, t: DemoTimeouts = {}) {
  const { db, config, queue, bus, vocabStore } = ctx;
  const drainMs = t.drainMs ?? 20_000;
  const stopMs = t.stopMs ?? 20_000;
  let busy: 'reset' | 'save' | null = null;
  let active = 0;

  // ── 문지기: 되돌리는 동안 바꾸기 요청을 막고, 처리 중인 바꾸기 요청 수를 센다 ──
  app.addHook('onRequest', async (req: Tracked, reply) => {
    if (!WRITE.has(req.method) || !req.url.startsWith('/api/') || req.url.startsWith('/api/demo')) return;
    if (busy === 'reset') return reply.status(503).send({ error: '시연 데이터를 되돌리는 중입니다 — 잠시 후 다시 해 주세요' });
    req[inflight] = true;
    active++;
  });
  const done = async (req: Tracked) => {
    if (req[inflight]) {
      req[inflight] = false;
      active--;
    }
  };
  app.addHook('onResponse', done);
  app.addHook('onRequestAbort', done);

  app.get('/api/demo', async () => ({
    snapshot: snapshotInfo(config.dataDir),
    beforeReset: beforeResetInfo(config.dataDir),
    busy,
  }));

  app.post('/api/demo/save', async () => {
    if (busy) throw new UserError('다른 시연 작업이 진행 중입니다', 409);
    busy = 'save';
    try {
      return { snapshot: saveSnapshot(db, config.dataDir) };
    } finally {
      busy = null;
    }
  });

  app.post<{ Body: { undo?: boolean } | undefined }>('/api/demo/reset', async (req) => {
    const undo = req.body?.undo === true;
    if (busy) throw new UserError('다른 시연 작업이 진행 중입니다', 409);
    if (undo ? !beforeResetInfo(config.dataDir) : !snapshotInfo(config.dataDir)) {
      throw new UserError(undo ? '되살릴 이전 상태가 없습니다' : '시연 저장본이 없습니다 — 먼저 npm run demo:save', 404);
    }
    busy = 'reset';
    const wasRunning = queue.state !== 'stopped';
    let stopping: Promise<void> | null = null;
    try {
      // 2) 처리 중이던 사진 올리기 등이 끝나기를 기다린다
      const until = Date.now() + drainMs;
      while (active > 0) {
        if (Date.now() > until) throw new UserError('사진을 저장하는 중이라 되돌리지 못했습니다 — 올리기가 끝난 뒤 다시 눌러 주세요', 503);
        await wait(50);
      }
      // 3) 분석 멈추기 (분석 중이던 사진은 대기로)
      const analyzing = queue.currentPhotoId;
      stopping = queue.stop();
      const stopped = await Promise.race([stopping.then(() => true), wait(stopMs).then(() => false)]);
      if (!stopped) throw new UserError('AI 분석이 멈추지 않아 되돌리지 못했습니다 — 잠시 후 다시 눌러 주세요', 503);
      const r = resetFromSnapshot(db, config.dataDir, { undo });
      vocabStore.reload();
      bus.emit({ type: 'demo-reset', stoppedAnalysis: analyzing !== null });
      return { ...r, stoppedAnalysis: analyzing };
    } finally {
      // 4) 성공하든 실패하든 대기열은 원래대로, 문은 다시 연다
      if (wasRunning) {
        if (stopping) void stopping.then(() => queue.start());
        else queue.start();
      }
      busy = null;
    }
  });
}
