import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigError, isCloudModel, parseConfig } from '../../src/server/config';
import { DATA_SUBDIRS, ensureDataDir } from '../../src/server/data-dir';

describe('설정 읽기', () => {
  it('아무것도 없으면 명세의 기본값을 쓴다', () => {
    const c = parseConfig({}, '/proj');
    expect(c.port).toBe(4310);
    expect(c.host).toBe('127.0.0.1');
    expect(c.dataDir).toBe(path.resolve('/proj/data'));
    expect(c.ai).toMatchObject({
      model: 'qwen3-vl:2b-instruct',
      keepAlive: '30m',
      numCtx: 8192,
      numPredict: { 건축: 512, 전시: 1536 },
      repetitionGuard: true,
      repeatPenalty: null,
      temperature: 0.2,
      think: false,
      ollamaHost: 'http://localhost:11434',
    });
    expect(c.image).toMatchObject({ analyzeMaxPx: 1024, analyzeMaxPxText: 1280, heicDecoder: 'auto' });
    expect(c.pairingWindowSec).toBe(120);
    expect(c.pdfAuthor).toBe('Eojin SONG');
  });

  it('값을 바꿀 수 있다', () => {
    const c = parseConfig(
      { PORT: '5000', OLLAMA_MODEL: 'qwen3-vl:2b-instruct', OLLAMA_THINK: 'true', OLLAMA_HOST: 'http://127.0.0.1:11434/' },
      '/proj',
    );
    expect(c.port).toBe(5000);
    expect(c.ai.model).toBe('qwen3-vl:2b-instruct');
    expect(c.ai.think).toBe(true);
    expect(c.ai.ollamaHost).toBe('http://127.0.0.1:11434');
  });

  it('잘못된 값은 한국어로 모아서 알려 준다', () => {
    try {
      parseConfig({ PORT: '여덟', OLLAMA_THINK: '아마도', HEIC_DECODER: 'magic' }, '/proj');
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      const problems = (err as ConfigError).problems.join('\n');
      expect(problems).toContain('PORT');
      expect(problems).toContain('OLLAMA_THINK');
      expect(problems).toContain('HEIC_DECODER');
    }
  });

  it("':cloud' 모델은 거부한다", () => {
    expect(isCloudModel('qwen3-vl:235b-cloud')).toBe(true);
    expect(isCloudModel('gpt-oss:cloud')).toBe(true);
    expect(isCloudModel('qwen3-vl:2b')).toBe(false);
    expect(isCloudModel('qwen3-vl:2b-instruct')).toBe(false);
    expect(() => parseConfig({ OLLAMA_MODEL: 'qwen3-vl:235b-cloud' })).toThrow('외부로 전송');
  });
});

describe('data 폴더 준비', () => {
  it('하위 칸을 모두 만들고, 두 번 실행해도 안전하다', () => {
    const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fa-data-')), 'data');
    ensureDataDir(dir);
    ensureDataDir(dir);
    for (const sub of DATA_SUBDIRS) expect(fs.statSync(path.join(dir, sub)).isDirectory()).toBe(true);
    expect(fs.readdirSync(path.join(dir, 'tmp'))).toEqual([]);
    fs.rmSync(path.dirname(dir), { recursive: true, force: true });
  });
});
