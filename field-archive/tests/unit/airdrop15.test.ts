import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analyzeOptionsFrom, createProvider } from '../../src/server/ai';
import { buildApp } from '../../src/server/app';
import { parseConfig } from '../../src/server/config';
import { type Db, openDb } from '../../src/server/db/db';
import { ensureDataDir } from '../../src/server/data-dir';
import { EventBus, type LiveEvent } from '../../src/server/events/bus';
import { DropWatcher, dropKind, type DropFile } from '../../src/server/ingest/airdrop-watch';
import { AnalysisQueue } from '../../src/server/queue/worker';
import { VocabularyStore } from '../../src/server/vocab/vocabulary';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fa-drop-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('15단계: AirDrop 받기 — 다운로드 폴더 지켜보기', () => {
  it('사진·글 메모만 받고, 받는 중인 임시 파일·숨은 파일은 건너뛴다', () => {
    expect(dropKind('IMG_0001.HEIC')).toBe('image');
    expect(dropKind('세운상가.jpg')).toBe('image');
    expect(dropKind('memo.txt')).toBe('text');
    expect(dropKind('IMG_0002.jpg.download')).toBeNull();
    expect(dropKind('.DS_Store')).toBeNull();
    expect(dropKind('clip.mov')).toBeNull();
    expect(dropKind('report.pdf')).toBeNull();
  });

  it('켜기 전에 있던 파일은 그대로, 켠 뒤 새로 들어와 크기가 멈춘 파일만 한 번씩 알린다', async () => {
    fs.writeFileSync(path.join(dir, 'old.jpg'), 'old');
    const got: DropFile[] = [];
    const w = new DropWatcher({ dir, pollMs: 0, onFile: (f) => got.push(f) });
    w.start();
    expect(w.on).toBe(true);
    fs.writeFileSync(path.join(dir, 'new.jpg'), 'ab');
    fs.writeFileSync(path.join(dir, 'IMG_9.HEIC.download'), 'x');
    expect(await w.scan()).toEqual([]); // 처음 본 것 → 다 받아졌는지 한 번 더 본다
    fs.appendFileSync(path.join(dir, 'new.jpg'), 'cd'); // 아직 받는 중
    expect(await w.scan()).toEqual([]);
    const done = await w.scan();
    expect(done.map((f) => f.name)).toEqual(['new.jpg']);
    expect(done[0]).toMatchObject({ kind: 'image', size: 4 });
    expect(await w.scan()).toEqual([]); // 다시 알리지 않는다
    expect(got).toHaveLength(1);
    expect(w.get(got[0]!.id)?.path).toBe(path.join(dir, 'new.jpg'));
    // 받기가 끝나 이름이 바뀌면(.download 가 빠지면) 그때 받는다
    fs.renameSync(path.join(dir, 'IMG_9.HEIC.download'), path.join(dir, 'IMG_9.HEIC'));
    await w.scan();
    expect((await w.scan()).map((f) => f.name)).toEqual(['IMG_9.HEIC']);
    w.stop();
    fs.writeFileSync(path.join(dir, 'after.jpg'), 'z');
    expect(await w.scan()).toEqual([]); // 끈 뒤에는 아무것도
  });

  it('빈 파일은 기다리고, 폴더가 없으면 켜지지 않는다', async () => {
    const w = new DropWatcher({ dir, pollMs: 0, onFile: () => undefined });
    w.start();
    fs.writeFileSync(path.join(dir, 'zero.jpg'), '');
    await w.scan();
    expect(await w.scan()).toEqual([]);
    w.stop();
    expect(() => new DropWatcher({ dir: path.join(dir, 'nope'), onFile: () => undefined }).start()).toThrow('받을 폴더가 없습니다');
  });
});

describe('15단계: AirDrop 창구', () => {
  let dataDir: string;
  let db: Db;
  let app: FastifyInstance;
  let queue: AnalysisQueue;
  let events: LiveEvent[];
  beforeEach(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fa-drop-data-'));
    const config = parseConfig({ DATA_DIR: dataDir, HEIC_DECODER: 'libheif', INTAKE_DIR: dir });
    expect(config.intakeDir).toBe(dir);
    ensureDataDir(dataDir);
    db = openDb(dataDir);
    const vocabStore = new VocabularyStore(dataDir);
    const provider = createProvider(config);
    const bus = new EventBus();
    events = [];
    bus.on((e) => events.push(e));
    queue = new AnalysisQueue({ db, dataDir, vocab: () => vocabStore.vocabulary, provider, analyzeOptions: analyzeOptionsFrom(config), pairingWindowSec: 120, recheckMs: 60_000 });
    app = await buildApp({ config, db, vocabStore, provider, queue, bus }, { serveWeb: false, airdropPollMs: 40 });
  });
  afterEach(async () => {
    await queue.stop();
    await app.close();
    db.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('INTAKE_DIR 을 비우면 ~/Downloads', () => {
    expect(parseConfig({ DATA_DIR: dataDir }).intakeDir).toBe(path.join(os.homedir(), 'Downloads'));
    expect(parseConfig({ DATA_DIR: dataDir, INTAKE_DIR: '~/AirDrop' }).intakeDir).toBe(path.join(os.homedir(), 'AirDrop'));
  });

  it('켜면 새 사진을 알리고, 화면이 받아 갈 수 있다 · 끄면 멈춘다', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/airdrop' })).json()).toEqual({ on: false, dir });
    const on = await app.inject({ method: 'POST', url: '/api/airdrop', payload: { on: true }, headers: { origin: 'http://localhost:4310' } });
    expect(on.json()).toEqual({ on: true, dir });
    expect(events).toContainEqual({ type: 'airdrop', on: true, dir });
    fs.writeFileSync(path.join(dir, '을지로 157.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    fs.writeFileSync(path.join(dir, '메모.txt'), '세운상가 3층 난간');
    const deadline = Date.now() + 3000;
    while (events.filter((e) => e.type === 'airdrop-file').length < 2 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 30));
    const files = events.filter((e): e is Extract<LiveEvent, { type: 'airdrop-file' }> => e.type === 'airdrop-file');
    expect(files.map((f) => [f.name, f.kind]).sort()).toEqual([
      ['메모.txt', 'text'],
      ['을지로 157.jpg', 'image'],
    ]);
    const img = files.find((f) => f.kind === 'image')!;
    const got = await app.inject({ method: 'GET', url: `/api/airdrop/files/${img.id}` });
    expect(got.statusCode).toBe(200);
    expect(got.headers['content-type']).toBe('image/jpeg');
    expect(decodeURIComponent(String(got.headers['x-file-name']))).toBe('을지로 157.jpg');
    expect(got.rawPayload.length).toBe(4);
    expect((await app.inject({ method: 'GET', url: '/api/airdrop/files/nope' })).statusCode).toBe(404);

    const off = await app.inject({ method: 'POST', url: '/api/airdrop', payload: { on: false } });
    expect(off.json()).toEqual({ on: false, dir });
  });

  it('다른 컴퓨터·다른 사이트에서는 켤 수 없다', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/airdrop', payload: { on: true }, headers: { origin: 'https://evil.example' } });
    expect(r.statusCode).toBe(403);
    const r2 = await app.inject({ method: 'POST', url: '/api/airdrop', payload: { on: true }, remoteAddress: '192.168.0.9' });
    expect(r2.statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/airdrop', payload: { on: 'yes' } })).statusCode).toBe(400);
  });
});
