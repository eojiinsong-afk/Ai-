import { describe, expect, it } from 'vitest';
import { baseAudioMime, clock, micErrorText, pickRecorderMime } from '../../src/web/lib/recorder';
import { hrefOf, parse, sectionOf } from '../../src/web/lib/routes';
import { platesOf } from '../../src/web/lib/plates';
import type { Photo } from '../../src/web/lib/api';

describe('12단계 녹음 형식', () => {
  it('Safari 는 audio/mp4, Chrome 은 audio/webm;codecs=opus 를 고른다', () => {
    expect(pickRecorderMime((m) => m === 'audio/mp4')).toBe('audio/mp4');
    expect(pickRecorderMime((m) => m.startsWith('audio/webm'))).toBe('audio/webm;codecs=opus');
    expect(pickRecorderMime(() => false)).toBe('');
    expect(
      pickRecorderMime(() => {
        throw new Error('x');
      }),
    ).toBe('');
  });
  it('서버·Gemini 로 보낼 MIME 은 codecs 를 뗀 꼴로', () => {
    expect(baseAudioMime('audio/webm;codecs=opus')).toBe('audio/webm');
    expect(baseAudioMime('audio/mp4; codecs="mp4a.40.2"')).toBe('audio/mp4');
    expect(baseAudioMime('audio/x-m4a')).toBe('audio/mp4');
    expect(baseAudioMime('video/webm')).toBe('audio/webm');
    expect(baseAudioMime('')).toBe('audio/webm');
  });
  it('시간 표시와 마이크 오류 문구', () => {
    expect(clock(0)).toBe('00:00');
    expect(clock(65.7)).toBe('01:05');
    expect(micErrorText({ name: 'NotAllowedError' })).toMatch('마이크 사용이 거절');
    expect(micErrorText({ name: 'NotFoundError' })).toMatch('마이크를 찾지 못했습니다');
    expect(micErrorText(new Error('boom'))).toMatch('boom');
  });
});

describe('12단계 주소 — 접수 / 확인 / 출력', () => {
  it('새 화면 주소를 읽고 쓴다', () => {
    for (const name of ['intake', 'training', 'output', 'map', 'tracks'] as const) {
      expect(parse(hrefOf({ name }))).toEqual({ name });
    }
    expect(parse('#/')).toEqual({ name: 'library' });
    expect(parse('#/books/abc')).toEqual({ name: 'book', id: 'abc' });
    expect(parse('#/map?pick=abc')).toEqual({ name: 'map' });
  });
  it('세 원 중 어디에 불이 들어오는지', () => {
    expect(sectionOf({ name: 'intake' })).toBe('intake');
    expect(sectionOf({ name: 'output' })).toBe('output');
    for (const name of ['library', 'tracks', 'map', 'training'] as const) expect(sectionOf({ name })).toBe('view');
    expect(sectionOf({ name: 'book', id: 'x' })).toBe('view');
  });
});

describe('12단계 서고 — 필름 칸 순서', () => {
  const p = (id: string, bookId: string, capturedAt: string | null) => ({ id, bookId, capturedAt }) as unknown as Photo;
  it('검색 결과(최근 먼저)를 문헌철마다 촬영 순(시각 없는 것은 뒤)으로', () => {
    const items = [p('b2', 'B', '2026-03-02'), p('a3', 'A', '2026-01-03'), p('a1', 'A', '2026-01-01'), p('b1', 'B', '2026-03-01'), p('ax', 'A', null)];
    const m = platesOf(items);
    expect(m.get('A')!.map((x: Photo) => x.id)).toEqual(['a1', 'a3', 'ax']);
    expect(m.get('B')!.map((x: Photo) => x.id)).toEqual(['b1', 'b2']);
  });
});
