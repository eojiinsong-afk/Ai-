/**
 * 웹 서버 조립 — 창구(route)들을 한데 묶는다.
 * 시험에서는 이 함수로 서버를 만들어 실제 포트 없이 요청을 보내 본다.
 */
import fs from 'node:fs';
import path from 'node:path';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { PROJECT_ROOT } from './config';
import { BookNotFoundError } from './db/repo/books';
import { DuplicatePhotoError, PhotoNotFoundError } from './db/repo/photos';
import { airdropRoutes } from './routes/airdrop';
import { archiveRoutes } from './routes/archive';
import { bookRoutes } from './routes/books';
import { type DemoTimeouts, demoRoutes } from './routes/demo';
import { exportRoutes, type Revealer } from './routes/exports';
import type { AppContext } from './routes/context';
import { UserError } from './routes/context';
import { photoRoutes } from './routes/photos';
import { settingsRoutes } from './routes/settings';
import { systemRoutes } from './routes/system';
import { trainingRoutes } from './routes/training';

export const WEB_DIST = path.join(PROJECT_ROOT, 'web-dist');
/** 한 장 최대 크기 (RAW·큰 HEIC 대비) */
export const MAX_UPLOAD_BYTES = 300 * 1024 * 1024;

export interface BuildOptions {
  /** 만들어 둔 화면(web-dist)을 함께 내보낼지 (기본: 폴더가 있으면) */
  serveWeb?: boolean;
  logger?: boolean;
  /** Finder 에서 보기 (시험에서는 가짜로 바꿔 끼운다) */
  reveal?: Revealer;
  /** 시연 되돌리기 기다림 시간 (시험용) */
  demo?: DemoTimeouts;
  /** AirDrop 폴더 훑는 간격 (시험에서는 0 = 직접 훑기) */
  airdropPollMs?: number;
  /** [키 설정] 이 키를 적는 .env 가 있는 폴더 (기본: field-archive, 시험에서는 임시 폴더) */
  envRoot?: string;
}

const HANGUL = /[가-힣]/;

export async function buildApp(ctx: AppContext, opts: BuildOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 1024 * 1024 });
  await app.register(multipart, { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });

  // 분석 대기열 소식을 화면으로 전달
  const offQueue = ctx.queue.on((event) => ctx.bus.emit({ type: 'queue', event }));
  app.addHook('onClose', async () => offQueue());

  app.setErrorHandler((err: Error & { statusCode?: number; code?: string }, _req, reply) => {
    if (err instanceof UserError) return reply.status(err.status).send({ error: err.message });
    if (err instanceof BookNotFoundError || err instanceof PhotoNotFoundError) return reply.status(404).send({ error: err.message });
    if (err instanceof DuplicatePhotoError) return reply.status(409).send({ error: err.message, existing: err.existing });
    if (err.code === 'FST_REQ_FILE_TOO_LARGE') return reply.status(413).send({ error: '사진 파일이 너무 큽니다 (최대 300MB)' });
    if (err.statusCode && err.statusCode < 500) return reply.status(err.statusCode).send({ error: err.message });
    // 저장소의 검사 오류는 한국어 문장 → 사용자에게 그대로 보여 준다
    if (HANGUL.test(err.message)) return reply.status(400).send({ error: err.message });
    app.log.error(err);
    return reply.status(500).send({ error: `서버 오류: ${err.message}` });
  });

  demoRoutes(app, ctx, opts.demo); // 맨 먼저: 되돌리는 동안 다른 창구의 바꾸기 요청을 막는 문지기 포함
  systemRoutes(app, ctx);
  settingsRoutes(app, ctx, opts.envRoot ?? PROJECT_ROOT);
  bookRoutes(app, ctx);
  photoRoutes(app, ctx);
  exportRoutes(app, ctx, opts.reveal);
  archiveRoutes(app, ctx);
  trainingRoutes(app, ctx);
  airdropRoutes(app, ctx, { pollMs: opts.airdropPollMs });

  // 저장된 사진·썸네일 (data 폴더 밖은 열 수 없음)
  for (const sub of ['images', 'thumbs', 'audio'] as const) {
    fs.mkdirSync(path.join(ctx.config.dataDir, sub), { recursive: true });
    await app.register(fastifyStatic, {
      root: path.join(ctx.config.dataDir, sub),
      prefix: `/files/${sub}/`,
      decorateReply: false,
      dotfiles: 'deny',
      // 18단계: 사진을 다시 세울 수 있으므로 늘 확인(304)하게 한다 — 같은 컴퓨터라 빠르다
      maxAge: 0,
      immutable: false,
    });
  }

  const serveWeb = opts.serveWeb ?? fs.existsSync(path.join(WEB_DIST, 'index.html'));
  if (serveWeb) {
    await app.register(fastifyStatic, { root: WEB_DIST, prefix: '/' });
    // 화면 안의 주소(/books/…)로 바로 들어와도 화면을 보여 준다
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !/^\/(api|files|assets)\//.test(req.url)) return reply.sendFile('index.html');
      return reply.status(404).send({ error: '없는 주소입니다' });
    });
  } else {
    app.setNotFoundHandler((_req, reply) => reply.status(404).send({ error: '없는 주소입니다' }));
  }
  return app;
}
