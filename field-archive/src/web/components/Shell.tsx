import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { queueProgress } from '../lib/records';
import { go, hrefOf, type Route, useRoute } from '../lib/router';
import { showError, useUi } from '../lib/store';
import { useLaser } from './Laser';

const TABS = [
  { no: '01', label: 'CRATE', route: { name: 'library' } },
  { no: '02', label: 'TRACKS', route: { name: 'tracks' } },
  { no: '03', label: 'MAP', route: { name: 'map' } },
] as const satisfies ReadonlyArray<{ no: string; label: string; route: Route }>;

/** 위쪽 고정 바 (시안 그대로): 브랜드 / 01 CRATE · 02 TRACKS · 03 MAP / 검색 · AI 상태 · 진행 막대 · LASER */
export function TopBar() {
  const route = useRoute();
  const current = route.name === 'book' ? 'tracks' : route.name;
  const laser = useLaser();
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);

  return (
    <header className="topbar">
      <a
        className="brand"
        href="#/"
        aria-label="FIELD ARCHIVE RECORDS home"
        onClick={() => {
          useUi.getState().clearSearch();
          window.scrollTo({ top: 0 });
        }}
      >
        <span className="brand-mark" aria-hidden="true">
          <i />
        </span>
        <span className="brand-copy">
          <span className="brand-name">FIELD ARCHIVE RECORDS</span>
          <span className="brand-sub">SPATIAL OBSERVATION UNIT / 026</span>
        </span>
      </a>

      <nav className="main-nav" aria-label="Main navigation" role="tablist">
        {TABS.map((t, i) => (
          <button
            key={t.label}
            ref={(el) => {
              tabs.current[i] = el;
            }}
            className="nav-tab"
            role="tab"
            type="button"
            aria-selected={current === t.route.name}
            tabIndex={current === t.route.name ? 0 : -1}
            onClick={() => {
              // 02 TRACKS 를 누르면: 지금 보던 레코드가 있으면 그대로, 없으면 모든 트랙
              if (t.route.name === 'tracks' && route.name === 'book') return;
              if (t.route.name === 'library') useUi.getState().clearSearch();
              go(t.route);
            }}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
              e.preventDefault();
              tabs.current[(i + (e.key === 'ArrowRight' ? 1 : -1) + TABS.length) % TABS.length]?.focus();
            }}
          >
            <span className="tab-no">{t.no}</span>
            {t.label}
          </button>
        ))}
      </nav>

      <div className="header-tools">
        <SearchBox route={route} />
        <div className="system-readout" aria-label="System status">
          <AiStatus />
          <AnalysisStatus />
        </div>
        <button className="laser-toggle" type="button" aria-pressed={laser.on} onClick={laser.toggle}>
          <span className="switch-dot" />
          <span>{laser.on ? 'LASER ON' : 'LASER OFF'}</span>
        </button>
      </div>
    </header>
  );
}

/** 통합 검색: 제목·태그·설명·사진 속 글자. ⌘K 로 바로 이동. 레코드 안에서는 그 레코드만 */
function SearchBox({ route }: { route: Route }) {
  const q = useUi((s) => s.q);
  const setQ = useUi((s) => s.setQ);
  const clear = useUi((s) => s.clearSearch);
  const [text, setText] = useState(q);
  const input = useRef<HTMLInputElement>(null);
  const routeRef = useRef(route);
  routeRef.current = route;

  useEffect(() => setText(q), [q]);
  useEffect(() => {
    const t = setTimeout(() => {
      setQ(text);
      // CRATE·MAP 에서 찾기 시작하면 결과는 TRACKS 화면에
      const r = routeRef.current;
      if (text.trim() && (r.name === 'library' || r.name === 'map')) go({ name: 'tracks' });
    }, 180);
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

  return (
    <label className="search-wrap">
      <input
        ref={input}
        className="search-input"
        type="search"
        placeholder="SEARCH / KEYWORD"
        autoComplete="off"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setText('');
            clear();
            input.current?.blur();
          }
        }}
        aria-label="통합 검색 (⌘K)"
        title="제목·태그·설명·사진 속 글자 (⌘K)"
      />
    </label>
  );
}

/** 분석 진행: ANALYZING 3/12 + 다홍 막대 */
function AnalysisStatus() {
  const { data } = useQuery({ queryKey: ['state'], queryFn: api.state, refetchInterval: 15_000 });
  const analyzing = useUi((s) => s.analyzing);
  const p = queueProgress(data?.counts);
  const busy = p.busy || analyzing !== null;
  return (
    <div className="analysis-status" title={analyzing ? `분석 중 · ${analyzing.filename}` : undefined}>
      <div className="line">
        <span>{busy ? 'ANALYZING' : data?.queue.state === 'paused' ? 'PAUSED' : 'ARCHIVED'}</span>
        <span>
          {p.done}/{p.total}
        </span>
      </div>
      <div className="progress">
        <i style={{ width: `${p.total ? p.ratio * 100 : 0}%`, transition: 'width .5s' }} />
      </div>
    </div>
  );
}

/** AI 상태 (누르면 자세히: 모델·깨우기·실패 다시) */
function AiStatus() {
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
  const tone = !ai ? 'wait' : paused || !ok ? 'bad' : ai.loaded ? 'ok' : 'wait';
  const label = !ai
    ? 'AI …'
    : paused
      ? 'AI PAUSED'
      : ai.state === 'not_running'
        ? 'OLLAMA OFF'
        : ai.state === 'model_missing'
          ? 'NO MODEL'
          : ai.state === 'error'
            ? 'AI ERROR'
            : ai.loaded
              ? 'AI READY'
              : 'AI STANDBY';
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
    <div className="ai-wrap" ref={box}>
      <button type="button" className={`ai-status ${tone}`} onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span className="status-dot" />
        {label}
        {failed > 0 && <span className="ai-fail">FAIL {failed}</span>}
      </button>
      {open && ai && (
        <div className="popover">
          <div className="eyebrow">AI VISION / LOCAL</div>
          <h4>{ai.model}</h4>
          <p>
            {paused ? `${data?.queue.pausedBecause ?? ''} — Ollama 가 다시 켜지면 10초 안에 저절로 이어서 분석합니다.` : ai.message}
          </p>
          {data && (
            <div className="meta-row">
              <span className="meta-key">QUEUE</span>
              <span className="meta-value">
                DONE {data.counts.done} · WAIT {data.counts.pending + data.counts.processing} · FAIL {failed}
              </span>
            </div>
          )}
          <div className="row">
            <button type="button" className="action-btn" disabled={busy || !ok} onClick={() => run(api.warmup, 'AI 를 깨웠습니다')}>
              {busy && <span className="spinner" />}WARM UP
            </button>
            {failed > 0 && (
              <button type="button" className="action-btn signal-btn" disabled={busy} onClick={() => run(async () => api.retryFailed(), `실패한 사진 ${failed}장을 다시 분석합니다`)}>
                RETRY FAILED
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** 맨 아래 기술 정보 줄 */
export function SystemFooter() {
  return (
    <footer className="system-footer">
      <div className="left">
        <span className="footer-mark">✳</span>
        <span>FIELD ARCHIVE RECORDS</span>
        <span>BUILD / 026.03</span>
      </div>
      <div className="right">
        <span>LOCAL-FIRST / 127.0.0.1</span>
        <span>DATA / ./data</span>
        <a href={hrefOf({ name: 'library' })}>© 2026 FAR</a>
      </div>
    </footer>
  );
}

/** 화면 맨 위 제목 (시안의 page-heading) */
export function PageHeading({ kicker, title, accent, after = '', right }: { kicker: string; title: string; accent: string; after?: string; right?: React.ReactNode }) {
  return (
    <div className="page-heading">
      <div>
        <div className="eyebrow section-kicker">{kicker}</div>
        <h1>
          {title} <span>{accent}</span>
          {after}
        </h1>
      </div>
      {right}
    </div>
  );
}
