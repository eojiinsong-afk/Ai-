/**
 * 15단계: [AirDrop 받기] 창구 — 3열 스위치로 켜고 끈다. 이 컴퓨터(127.0.0.1)에서 연 화면만.
 *   GET  /api/airdrop            지금 켜져 있는지 · 지켜보는 폴더
 *   POST /api/airdrop  {on}      켜기/끄기
 *   GET  /api/airdrop/files/:id  알린 파일 가져가기 (화면이 3열 접수 칸에 넣는다)
 * 새 파일이 다 받아지면 { type: 'airdrop-file' } 소식을 보낸다.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { DropWatcher } from '../ingest/airdrop-watch';
import { type AppContext, UserError } from './context';
import { isLocalRequest } from './settings';

const MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.dng': 'image/x-adobe-dng',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

export interface AirdropState {
  on: boolean;
  dir: string;
}

export function airdropRoutes(app: FastifyInstance, ctx: AppContext, opts: { pollMs?: number } = {}) {
  const watcher = new DropWatcher({
    dir: ctx.config.intakeDir,
    pollMs: opts.pollMs,
    onFile: (f) => ctx.bus.emit({ type: 'airdrop-file', id: f.id, name: f.name, kind: f.kind, size: f.size }),
  });
  app.addHook('onClose', async () => watcher.stop());
  const state = (): AirdropState => ({ on: watcher.on, dir: watcher.dir });
  const localOnly = (req: Parameters<typeof isLocalRequest>[0]) => {
    if (!isLocalRequest(req)) throw new UserError('AirDrop 받기는 이 컴퓨터에서 연 화면에서만 됩니다', 403);
  };

  app.get('/api/airdrop', async () => state());

  app.post('/api/airdrop', async (req) => {
    localOnly(req);
    const on = (req.body as { on?: unknown } | null)?.on;
    if (typeof on !== 'boolean') throw new UserError('on 은 true/false');
    if (on) {
      try {
        watcher.start();
      } catch (err) {
        throw new UserError((err as Error).message);
      }
    } else watcher.stop();
    ctx.bus.emit({ type: 'airdrop', on: watcher.on, dir: watcher.dir });
    return state();
  });

  app.get('/api/airdrop/files/:id', async (req, reply) => {
    localOnly(req);
    const f = watcher.get((req.params as { id: string }).id);
    if (!f) throw new UserError('받은 파일을 찾을 수 없습니다', 404);
    const st = await fs.promises.stat(f.path).catch(() => null);
    if (!st?.isFile()) throw new UserError('받은 파일이 폴더에서 사라졌습니다', 404);
    reply.header('content-type', MIME[path.extname(f.name).toLowerCase()] ?? 'application/octet-stream');
    reply.header('x-file-name', encodeURIComponent(f.name));
    reply.header('cache-control', 'no-store');
    return reply.send(fs.createReadStream(f.path));
  });

  return watcher;
}
