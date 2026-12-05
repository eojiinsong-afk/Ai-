import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { go } from '../lib/router';
import { searchActive, showError, useUi } from '../lib/store';
import { IconSearch, IconX } from './Icons';

export function TopBar() {
  return (
    <header className="topbar">
      <a className="brand" href="#/" onClick={() => useUi.getState().clearSearch()}>
        <span className="brand-mark" aria-hidden>
          <i />
          <i />
          <i />
        </span>
        <span>
          <div className="brand-name">답사 서재</div>
          <div className="brand-sub">FIELD ARCHIVE BOOKS</div>
        </span>
      </a>
      <SearchBox />
      <div className="topbar-right">
        <QueueStatus />
        <AiBadge />
      </div>
    </header>
  );
}

/** 통합 검색창: 제목·태그·설명·사진 속 글자를 한 번에. ⌘K 로 바로 이동 */
function SearchBox() {
  const q = useUi((s) => s.q);
  const tags = useUi((s) => s.tags);
  const domain = useUi((s) => s.domain);
  const setQ = useUi((s) => s.setQ);
  const clear = useUi((s) => s.clearSearch);
  const [text, setText] = useState(q);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => setText(q), [q]);
  useEffect(() => {
    const t = setTimeout(() => setQ(text), 180);
    return () => clearTimeout(t);
  }, [text, setQ]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        input.current?.focus();
        input.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const active = searchActive({ q, tags, domain });
  return (
    <div className="search">
      <span className="mag">
        <IconSearch />
      </span>
      <input
        ref={input}
        className="field"
        placeholder="검색 — 장소, 작가, 태그, 사진 속 글자 (⌘K)"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setText('');
            clear();
            input.current?.blur();
          }
        }}
        aria-label="통합 검색"
      />
      {active && (
        <button
          type="button"
          className="btn ghost icon-btn clear"
          aria-label="검색 지우기"
          onClick={() => {
            setText('');
            clear();
          }}
        >
          <IconX />
        </button>
      )}
    </div>
  );
}

/** 분석 진행: "분석 중 · IMG_0001.HEIC · 남은 11장" */
function QueueStatus() {
  const a = useUi((s) => s.analyzing);
  if (!a) return null;
  return (
    <span className="badge" title="AI 가 사진을 한 장씩 분석하고 있습니다">
      <span className="dot busy" />
      분석 중 <span className="mono faint" style={{ maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis' }}>{a.filename}</span>
      {a.remaining > 1 && <span className="faint">남은 {a.remaining - 1}장</span>}
    </span>
  );
}

/** AI 상태 배지 + 누르면 자세히 */
function AiBadge() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['state'], queryFn: api.state, refetchInterval: 15_000 });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [open]);

  const ai = data?.ai;
  const paused = data?.queue.state === 'paused';
  const ok = ai && (ai.state === 'ready' || ai.state === 'loaded');
  const dot = !ai ? '' : paused || !ok ? 'bad' : ai.loaded ? 'ok' : 'warn';
  const label = !ai
    ? 'AI 확인 중'
    : paused
      ? '분석 멈춤'
      : ai.state === 'not_running'
        ? 'Ollama 꺼짐'
        : ai.state === 'model_missing'
          ? '모델 없음'
          : ai.state === 'error'
            ? 'AI 오류'
            : ai.loaded
              ? 'AI 준비됨'
              : 'AI 대기';
  const failed = data?.counts.failed ?? 0;

  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      useUi.getState().toast(done);
      void qc.invalidateQueries({ queryKey: ['state'] });
    } catch (err) {
      showError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ position: 'relative' }} ref={box}>
      <button type="button" className="badge" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span className={`dot ${dot}`} />
        {label}
        {failed > 0 && <span className="chip" style={{ height: 18, padding: '0 6px', fontSize: 11 }}>실패 {failed}</span>}
      </button>
      {open && ai && (
        <div className="popover">
          <h4>{ai.model}</h4>
          <p>
            {paused ? `${data?.queue.pausedBecause ?? ''} — Ollama 가 다시 켜지면 10초 안에 저절로 이어서 분석합니다.` : ai.message}
            {data && (
              <>
                <br />
                분석 완료 {data.counts.done}장 · 대기 {data.counts.pending + data.counts.processing}장 · 실패 {failed}장
              </>
            )}
          </p>
          <div className="row">
            <button type="button" className="btn sm" disabled={busy || !ok} onClick={() => run(api.warmup, 'AI 를 깨웠습니다')}>
              {busy && <span className="spinner" />}AI 미리 깨우기
            </button>
            {failed > 0 && (
              <button
                type="button"
                className="btn sm primary"
                disabled={busy}
                onClick={() => run(async () => api.retryFailed(), `실패한 사진 ${failed}장을 다시 분석합니다`)}
              >
                실패한 사진 모두 재시도
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export const goHome = () => go({ name: 'library' });
