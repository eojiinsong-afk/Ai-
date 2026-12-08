import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { DEMO_NOTICE_STOPPED, reloadAfterDemoReset, takeDemoNotice } from '../lib/demo';
import { queueProgress } from '../lib/records';
import { go, hrefOf, type Route, useRoute } from '../lib/router';
import { showError, useUi } from '../lib/store';
import { useLaser } from './Laser';
import { useAudio } from '../lib/sound';
import { useLayoutMode } from '../lib/layout-mode';

const TABS = [
  { no: '01', label: '서고함', route: { name: 'library' } },
  { no: '02', label: '기록목록', route: { name: 'tracks' } },
  { no: '03', label: '소재지', route: { name: 'map' } },
] as const satisfies ReadonlyArray<{ no: string; label: string; route: Route }>;

/** 위쪽 고정 바: 브랜드 / 01 TABLE · 02 SCANS · 03 MAP / 검색 · AI 상태 · 진행 막대 · PILE|GRID · LASER · 소리 */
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
        aria-label="ARCHIVIST 처음 화면"
        onClick={() => {
          useUi.getState().clearSearch();
          window.scrollTo({ top: 0 });
        }}
      >
        <span className="brand-mark" aria-hidden="true">
          <i />
        </span>
        <span className="brand-copy">
          <span className="brand-name">ARCHIVIST</span>
          <span className="brand-sub">건축답사 마이크로필름 서고</span>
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
              // 02 SCANS 를 누르면: 지금 보던 프로젝트가 있으면 그대로, 없으면 모든 사진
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
        <LayoutSwitch />
        <button className="laser-toggle" type="button" aria-pressed={laser.on} onClick={laser.toggle} title={laser.on ? "레이저 조준선 끄기" : "레이저 조준선 켜기"} aria-label={laser.on ? "LASER ON" : "LASER OFF"}>
          <span className="switch-dot" />
          <span>{laser.on ? 'LASER ON' : 'LASER OFF'}</span>
        </button>
        <AudioControls />
      </div>
    </header>
  );
}

/** 소리: 효과음(SFX) · 배경음(BGM) 따로 켜고 끄기 + 둘 다 끄기(MUTE) */
function AudioControls() {
  const { sfx, bgm, toggleSfx, toggleBgm, toggleMute } = useAudio();
  const muted = !sfx && !bgm;
  return (
    <div className={`audio-controls${muted ? ' muted' : ''}`} role="group" aria-label="소리">
      <button type="button" className={`audio-mute${muted ? ' on' : ''}`} onClick={toggleMute} aria-pressed={muted} title={muted ? '소리 켜기 (효과음)' : '모든 소리 끄기'} aria-label={muted ? '소리 켜기' : '모든 소리 끄기 (MUTE)'}>
        <span className={`sound-bars${bgm ? ' live' : ''}`} aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
        </span>
      </button>
      <button type="button" className={sfx ? 'on' : ''} aria-pressed={sfx} onClick={toggleSfx} title={sfx ? '효과음 끄기' : '효과음 켜기'}>
        SFX
      </button>
      <button type="button" className={bgm ? 'on' : ''} aria-pressed={bgm} onClick={toggleBgm} title={bgm ? '배경음 끄기' : '배경음 켜기 (미니멀 테크노)'}>
        BGM
      </button>
    </div>
  );
}

/** 전역 PILE | GRID 스위치 — 테이블·스캔 화면 모두 이것 하나로. 이 기기에 기억 */
function LayoutSwitch() {
  const mode = useLayoutMode((s) => s.mode);
  const setMode = useLayoutMode((s) => s.setMode);
  return (
    <div className="layout-switch" role="radiogroup" aria-label="사진 배치 (PILE 더미 / GRID 격자)">
      {(
        [
          ['pile', 'PILE'],
          ['grid', 'GRID'],
        ] as const
      ).map(([m, label]) => (
        <button key={m} type="button" role="radio" aria-checked={mode === m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)} title={m === 'pile' ? '사진 더미로 보기' : '격자로 보기'}>
          {label}
        </button>
      ))}
    </div>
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
      // TABLE·MAP 에서 찾기 시작하면 결과는 SCANS 화면에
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
        placeholder="서지 검색 / 청구기호·키워드"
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
          <div className="eyebrow">{ai.model.toLowerCase().includes('gemini') ? 'AI · GEMINI (온라인)' : 'AI VISION / LOCAL'}</div>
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
        <span>ARCHIVIST · 건축답사 마이크로필름 서고</span>
        <span>CLASS 540 / 건축</span>
      </div>
      <div className="right">
        <span>LOCAL-FIRST / 127.0.0.1</span>
        <span>DATA / ./data</span>
        <a href={hrefOf({ name: 'library' })}>© 2026 ARCHIVIST</a>
        <DemoReset />
      </div>
    </footer>
  );
}

const when = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** 푸터 오른쪽 구석: 시연 저장본으로 되돌리기 (저장본이 없으면 보이지 않는다) */
function DemoReset() {
  const { data } = useQuery({ queryKey: ['demo'], queryFn: api.demo, staleTime: 30_000 });
  const { data: state } = useQuery({ queryKey: ['state'], queryFn: api.state, refetchInterval: 15_000 });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const n = takeDemoNotice();
    if (n) useUi.getState().toast(n);
  }, []);
  const snap = data?.snapshot;
  if (!snap) return null;
  const working = (state?.counts.pending ?? 0) + (state?.counts.processing ?? 0);

  const reset = async () => {
    const answer = await useUi.getState().ask({
      title: '시연 서고를 처음 상태로 되돌릴까요?',
      body: [
        `저장본: ${when(snap.savedAt)} / 문헌철 ${snap.records}개 · 도판 ${snap.photos}장`,
        working > 0 ? `지금 분석 중이거나 기다리는 사진 ${working}장은 먼저 안전하게 멈춘 뒤 되돌립니다.` : null,
        '그 뒤에 접수하거나 고친 내용(청구기호·분류 색인·도판 교정 포함), 열람·복사함과 화면 설정이 모두 저장본 상태로 돌아갑니다.',
        '되돌리기 직전 상태는 data/demo-snapshot/before-reset 에 남아 있어 npm run demo:undo 로 되살릴 수 있습니다.',
      ]
        .filter(Boolean)
        .join('\n'),
      actions: [
        { label: '취소', value: 'cancel', kind: 'ghost' },
        { label: '시연 서고 초기화', value: 'reset', kind: 'danger' },
      ],
    });
    if (answer !== 'reset') return;
    setBusy(true);
    try {
      const r = await api.demoReset();
      reloadAfterDemoReset(r.stoppedAnalysis ? DEMO_NOTICE_STOPPED : undefined);
    } catch (err) {
      showError(err);
      setBusy(false);
    }
  };

  return (
    <button type="button" className="demo-reset" onClick={() => void reset()} disabled={busy} title={`시연 저장본 ${when(snap.savedAt)} 으로 되돌리기`}>
      {busy ? <span className="spinner" /> : <i aria-hidden="true">↺</i>}
      {busy ? '초기화 중…' : '시연 서고 초기화'}
    </button>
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
