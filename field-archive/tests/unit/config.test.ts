import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigError, parseConfig } from '../../src/server/config';
import { DATA_SUBDIRS, ensureDataDir } from '../../src/server/data-dir';

describe('설정 읽기', () => {
  it('아무것도 없으면 명세의 기본값을 쓴다', () => {
    const c = parseConfig({}, '/proj');
    expect(c.port).toBe(4310);
    expect(c.host).toBe('127.0.0.1');
    expect(c.dataDir).toBe(path.resolve('/proj/data'));
    expect(c.ai).toMatchObject({
      numPredict: { 건축: 512, 전시: 1536 },
      repetitionGuard: true,
      repeatPenalty: null,
      temperature: 0.2,
      timeoutMs: 180_000,
    });
    expect(c.gemini).toMatchObject({ apiKey: '', model: 'gemini-3.5-flash-lite', baseUrl: 'https://generativelanguage.googleapis.com', maxPx: 1280 });
    expect(c.image).toMatchObject({ analyzeMaxPx: 1024, analyzeMaxPxText: 1280, heicDecoder: 'auto' });
    expect(c.pairingWindowSec).toBe(120);
    expect(c.pdfAuthor).toBe('Eojin SONG');
  });

  it('값을 바꿀 수 있다', () => {
    const c = parseConfig(
      { PORT: '5000', GEMINI_API_KEY: '  AIzaTest  ', GEMINI_MODEL: 'gemini-x', GEMINI_BASE_URL: 'http://127.0.0.1:9/', AI_TEMPERATURE: '0.5' },
      '/proj',
    );
    expect(c.port).toBe(5000);
    expect(c.gemini).toMatchObject({ apiKey: 'AIzaTest', model: 'gemini-x', baseUrl: 'http://127.0.0.1:9' });
    expect(c.ai.temperature).toBe(0.5);
  });

  it('잘못된 값은 한국어로 모아서 알려 준다', () => {
    try {
      parseConfig({ PORT: '여덟', AI_WARMUP_ON_START: '아마도', HEIC_DECODER: 'magic' }, '/proj');
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      const problems = (err as ConfigError).problems.join('\n');
      expect(problems).toContain('PORT');
      expect(problems).toContain('AI_WARMUP_ON_START');
      expect(problems).toContain('HEIC_DECODER');
    }
  });

  it('예전 Ollama 설정 줄은 무시한다 (14단계: Gemini 하나만)', () => {
    const c = parseConfig({ AI_PROVIDER: 'ollama', OLLAMA_MODEL: 'qwen3-vl:235b-cloud', OLLAMA_THINK: '아마도' }, '/proj');
    expect(c.ai).not.toHaveProperty('ollamaHost');
    expect(c.gemini.model).toBe('gemini-3.5-flash-lite');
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
