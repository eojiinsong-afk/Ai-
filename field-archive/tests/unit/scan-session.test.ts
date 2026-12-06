import { describe, expect, it } from 'vitest';
import { focusBoxes, type ScanSession, stepSession, summaryText } from '../../src/web/lib/scan-session';

const run = (events: Parameters<typeof stepSession>[1][], t0 = 1000) => {
  let s = null as ScanSession | null;
  let finished = null as ReturnType<typeof stepSession>['finished'];
  events.forEach((e, i) => {
    const r = stepSession(s, e, t0 + i * 1000);
    s = r.session;
    if (r.finished) finished = r.finished;
  });
  return { s: s as ScanSession | null, finished };
};

describe('스캔 차례 세기', () => {
  it('시작 → 끝 → 대기열 빔 = 완료 요약', () => {
    const { s, finished } = run([{ type: 'started', photoId: 'a', remaining: 3 }, { type: 'done' }, { type: 'started', photoId: 'b', remaining: 2 }, { type: 'done' }, { type: 'started', photoId: 'c', remaining: 1 }, { type: 'failed' }, { type: 'idle' }]);
    expect(s).toBeNull();
    expect(finished).toEqual({ done: 2, failed: 1, total: 3, ms: 6000 });
  });
  it('중간에 사진이 더 들어오면 전체 장수가 는다', () => {
    const { s } = run([{ type: 'started', photoId: 'a', remaining: 2 }, { type: 'done' }, { type: 'started', photoId: 'b', remaining: 6 }]);
    expect(s?.total).toBe(7);
  });
  it('멈춤·중지로 끝나면 완료 알림 없음', () => {
    expect(run([{ type: 'started', photoId: 'a', remaining: 3 }, { type: 'done' }, { type: 'paused' }]).finished).toBeNull();
    expect(run([{ type: 'started', photoId: 'a', remaining: 3 }, { type: 'stopped' }, { type: 'idle' }]).finished).toBeNull();
  });
  it('아무것도 안 했는데 idle 이면 조용히', () => {
    expect(run([{ type: 'idle' }]).finished).toBeNull();
  });
  it('알림 문장', () => {
    expect(summaryText({ done: 12, failed: 0, total: 12, ms: 75_000 })).toEqual({ title: 'SCAN COMPLETE · 12/12', sub: '사진 12장 분석을 모두 마쳤습니다 (1분 15초).' });
    expect(summaryText({ done: 2, failed: 1, total: 3, ms: 4000 }).title).toContain('1 FAILED');
  });
});

describe('초점 상자', () => {
  it('네 상자가 사진의 네 구역에 흩어진다', () => {
    const cells = new Set(focusBoxes('photo-9').map((b) => `${b.x + b.w / 2 < 0.5 ? 'L' : 'R'}${b.y + b.h / 2 < 0.5 ? 'T' : 'B'}`));
    expect(cells.size).toBe(4);
  });
  it('같은 사진은 같은 자리, 사진 안에 들어온다', () => {
    const a = focusBoxes('photo-1');
    expect(focusBoxes('photo-1')).toEqual(a);
    expect(focusBoxes('photo-2')).not.toEqual(a);
    for (const b of [...a, ...focusBoxes('x', 6)]) {
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.x + b.w).toBeLessThanOrEqual(1);
      expect(b.y + b.h).toBeLessThanOrEqual(1);
    }
  });
});
