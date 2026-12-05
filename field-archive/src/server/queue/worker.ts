/**
 * 분석 대기열 — 저장된 사진을 한 장씩 차례로 AI 로 분석한다.
 *
 *  1. 가장 먼저 올린 '대기' 사진을 꺼내 '분석 중'으로 표시
 *  2. 저장본 사진 + 책의 분야(건축/전시)로 분석
 *  3. 성공 → 결과 저장 '완료' / 실패 → 한국어 오류와 함께 '실패'
 *  4. 그 책의 작품-캡션 짝을 다시 계산
 *  5. 대기 사진이 없으면 새 사진이 들어올 때까지 쉰다
 *
 * Ollama 가 꺼졌거나 모델이 없으면: 사진을 실패로 쌓지 않고 '대기'로 둔 채 멈춘다.
 * 10초마다 Ollama 를 확인해서 다시 켜지면 저절로 이어 간다.
 * 끌 때(stop) 분석 중이던 사진은 '대기'로 되돌린다.
 *
 * 진행 소식(시작·완료·실패·멈춤·다시 시작·쉼)은 on() 으로 받는다. 2단계 화면의 실시간 표시가 이걸 쓴다.
 */
import fs from 'node:fs';
import path from 'node:path';
import { type AnalyzeOptions, analyzePhoto } from '../ai/analyze';
import { AnalysisError, type AnalysisErrorCode } from '../ai/errors';
import type { VisionProvider } from '../ai/provider';
import type { Db } from '../db/db';
import { getBook } from '../db/repo/books';
import {
  applyAnalysisResult,
  countByStatus,
  getPhoto,
  listPendingPhotoIds,
  markAnalysisFailed,
  markAnalysisPending,
  markAnalysisProcessing,
  type Photo,
  resetInterruptedAnalysis,
} from '../db/repo/photos';
import { repairBook } from '../pairing/apply';
import type { Vocabulary } from '../vocab/vocabulary';

export type QueueState = 'stopped' | 'running' | 'idle' | 'paused';

export type QueueEvent =
  | { type: 'started'; photoId: string; bookId: string; filename: string; remaining: number }
  | { type: 'done'; photo: Photo; ms: number; attempts: number }
  | { type: 'failed'; photoId: string; bookId: string; filename: string; error: string; code: AnalysisErrorCode; hint: string }
  | { type: 'paused'; reason: string; code: AnalysisErrorCode }
  | { type: 'resumed' }
  | { type: 'idle' }
  | { type: 'stopped' }
  | { type: 'paired'; bookId: string; changed: number; paired: number };

export interface QueueDeps {
  db: Db;
  dataDir: string;
  /** 단어장은 화면에서 단어가 추가될 수 있으므로 매번 최신을 받는다 */
  vocab: () => Vocabulary;
  provider: VisionProvider;
  analyzeOptions: AnalyzeOptions;
  pairingWindowSec: number;
  /** 멈춘 동안 Ollama 를 다시 확인하는 간격 (기본 10초) */
  recheckMs?: number;
}

/** 이 오류들은 사진 탓이 아니라 Ollama 쪽 문제 → 실패로 기록하지 않고 멈춘다 */
const PAUSE_CODES: AnalysisErrorCode[] = ['ollama_unreachable', 'model_missing'];

/** 기다리기: 시간이 지나거나 wake() 가 불리면 끝난다 */
class Wakeup {
  private resolve: (() => void) | null = null;
  private pending = false;
  wait(ms?: number): Promise<void> {
    if (this.pending) {
      this.pending = false;
      return Promise.resolve();
    }
    return new Promise((r) => {
      const timer = ms === undefined ? null : setTimeout(() => this.fire(), ms);
      this.resolve = () => {
        if (timer) clearTimeout(timer);
        r();
      };
    });
  }
  wake(): void {
    if (this.resolve) this.fire();
    else this.pending = true;
  }
  private fire() {
    const r = this.resolve;
    this.resolve = null;
    r?.();
  }
}

export class AnalysisQueue {
  private _state: QueueState = 'stopped';
  private listeners = new Set<(e: QueueEvent) => void>();
  private wakeup = new Wakeup();
  private loop: Promise<void> | null = null;
  private current: { id: string; abort: AbortController } | null = null;
  private pauseReason: string | null = null;
  private readonly recheckMs: number;

  constructor(private readonly deps: QueueDeps) {
    this.recheckMs = deps.recheckMs ?? 10_000;
  }

  get state(): QueueState {
    return this._state;
  }

  /** 멈춘 이유 (멈춤 상태일 때) */
  get pausedBecause(): string | null {
    return this._state === 'paused' ? this.pauseReason : null;
  }

  /** 지금 분석 중인 사진 */
  get currentPhotoId(): string | null {
    return this.current?.id ?? null;
  }

  /** 진행 소식 받기. 돌려주는 함수를 부르면 그만 받는다 */
  on(listener: (e: QueueEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(e: QueueEvent) {
    for (const l of this.listeners) {
      try {
        l(e);
      } catch {
        /* 듣는 쪽 오류가 대기열을 멈추지 않게 */
      }
    }
  }

  /** 대기열 시작. 지난번에 분석 도중 꺼졌다면 그 사진들을 대기로 되돌리고 시작한다 */
  start(): void {
    if (this.loop) return;
    resetInterruptedAnalysis(this.deps.db);
    this._state = 'running';
    this.loop = this.run().finally(() => {
      this.loop = null;
      this._state = 'stopped';
      this.emit({ type: 'stopped' });
    });
  }

  /** 새 사진이 들어왔거나 재시도를 눌렀을 때: 쉬는 중이면 깨우고, 멈춤 중이면 Ollama 를 바로 다시 확인 */
  wake(): void {
    this.wakeup.wake();
  }

  /** 끄기: 분석 중이던 사진은 대기로 되돌린다 */
  async stop(): Promise<void> {
    if (!this.loop) return;
    this._state = 'stopped';
    this.current?.abort.abort();
    this.wakeup.wake();
    await this.loop;
  }

  /** 대기 사진이 다 처리되어 쉬게 될 때까지(또는 꺼질 때까지) 기다린다 (명령줄·시험용) */
  whenIdle(): Promise<void> {
    if (this._state === 'idle' || this._state === 'stopped') return Promise.resolve();
    return new Promise((resolve) => {
      const off = this.on((e) => {
        if (e.type === 'idle' || e.type === 'stopped') {
          off();
          resolve();
        }
      });
    });
  }

  private stopped(): boolean {
    return this._state === 'stopped';
  }

  private async run(): Promise<void> {
    const { db } = this.deps;
    while (!this.stopped()) {
      if (this._state === 'paused') {
        await this.wakeup.wait(this.recheckMs);
        if (this.stopped()) break;
        const s = await this.deps.provider.status().catch(() => null);
        if (s && (s.state === 'ready' || s.state === 'loaded')) {
          this._state = 'running';
          this.pauseReason = null;
          this.emit({ type: 'resumed' });
        }
        continue;
      }

      const id = listPendingPhotoIds(db, 1)[0];
      if (!id) {
        if (this._state !== 'idle') {
          this._state = 'idle';
          this.emit({ type: 'idle' });
        }
        await this.wakeup.wait();
        if (!this.stopped()) this._state = 'running';
        continue;
      }
      this._state = 'running';
      await this.processOne(id);
    }
  }

  private async processOne(id: string): Promise<void> {
    const { db, dataDir } = this.deps;
    const photo = getPhoto(db, id);
    if (!photo) return;
    const book = getBook(db, photo.bookId);
    const remaining = countByStatus(db).pending; // 이 사진 포함 남은 수
    markAnalysisProcessing(db, id);
    this.emit({ type: 'started', photoId: id, bookId: photo.bookId, filename: photo.filename, remaining });

    const abort = new AbortController();
    this.current = { id, abort };
    const started = Date.now();
    try {
      let image: Buffer;
      try {
        image = fs.readFileSync(path.join(dataDir, photo.objectKey));
      } catch (err) {
        throw new AnalysisError('image_error', `저장된 사진 파일을 읽을 수 없습니다 (${(err as NodeJS.ErrnoException).code ?? (err as Error).message})`);
      }
      const out = await analyzePhoto(this.deps.provider, this.deps.vocab(), image, book?.category ?? '건축', {
        ...this.deps.analyzeOptions,
        signal: abort.signal,
      });
      if (this.stopped()) {
        markAnalysisPending(db, id);
        return;
      }
      if (!getPhoto(db, id)) return; // 분석 도중 지워진 사진
      const saved = applyAnalysisResult(db, id, out.result);
      this.emit({ type: 'done', photo: saved, ms: Date.now() - started, attempts: out.attempts });
      this.repair(photo.bookId);
    } catch (err) {
      if (this.stopped() || abort.signal.aborted) {
        if (getPhoto(db, id)) markAnalysisPending(db, id);
        return;
      }
      if (!getPhoto(db, id)) return;
      const e = err instanceof AnalysisError ? err : new AnalysisError('provider_error', (err as Error).message);
      if (PAUSE_CODES.includes(e.code)) {
        // Ollama 쪽 문제: 사진은 대기로 두고 멈춘다
        markAnalysisPending(db, id);
        this._state = 'paused';
        this.pauseReason = e.message;
        this.emit({ type: 'paused', reason: e.message, code: e.code });
        return;
      }
      markAnalysisFailed(db, id, e.stored);
      this.emit({ type: 'failed', photoId: id, bookId: photo.bookId, filename: photo.filename, error: e.stored, code: e.code, hint: e.hint });
    } finally {
      this.current = null;
    }
  }

  private repair(bookId: string) {
    const r = repairBook(this.deps.db, bookId, this.deps.pairingWindowSec);
    if (r.changed > 0) this.emit({ type: 'paired', bookId, ...r });
  }
}
