import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { DEMO_NOTICE_STOPPED, reloadAfterDemoReset, takeDemoNotice } from '../lib/demo';
import { queueProgress } from '../lib/records';
import { go, hrefOf, type Route, type Section, sectionOf, useRoute } from '../lib/router';
import { showError, useUi } from '../lib/store';
import { useAudio } from '../lib/sound';

/** 12단계: 위쪽 세 원 — 접수(빨강) / 확인(파랑) / 출력(초록). 둥근 것은 이 세 원뿐 */
const NAV = [
  { key: 'intake', label: '접수', color: '#E03A2F', route: { name: 'intake' }, hint: '사진 · 녹음 · 메모 · 좌표' },
  { key: 'view', label: '확인', color: '#1E56C5', route: { name: 'library' }, hint: '서고 · 소재지 · AI 훈련' },
  { key: 'output', label: '출력', color: '#1E824C', route: { name: 'output' }, hint: 'PDF · CSV' },
] as const satisfies ReadonlyArray<{ key: Section; label: string; color: string; route: Route; hint: string }>;

/** 확인 아래의 흑백 글자 스위치 */
const SUB = [
  { label: '서고', route: { name: 'library' }, on: ['library', 'book', 'tracks'] },
  { label: '소재지', route: { name: 'map' }, on: ['map'] },
  { label: 'AI 훈련', route: { name: 'training' }, on: ['training'] },
] as const satisfies ReadonlyArray<{ label: string; route: Route; on: readonly Route['name'][] }>;

/** 위쪽 고정 바: 글자 상표 / 세 원 / 엔진 표시 · 진행 · 소리 */
export function TopBar() {
  const route = useRoute();
  const section = sectionOf(route);
  return (
    <header className="topbar mono-bar">
      <a
        className="brand"
        href="#/"
        aria-label="ARCHIVIST 처음 화면"
        onClick={() => {
          useUi.getState().clearSearch();
          window.scrollTo({ top: 0 });
        }}
      >
        <span className="brand-name">ARCHIVIST</span>
        <span className="brand-sub">건축답사 마이크로필름 서고</span>
      </a>

      <nav className="circle-nav" aria-label="주 메뉴">
        {NAV.map((n) => (
          <button
            key={n.key}
            type="button"
            className={`circle-btn${section === n.key ? ' on' : ''}`}
            aria-current={section === n.key ? 'page' : undefined}
            title={n.hint}
            onClick={() => {
              if (n.key === 'view' && section === 'view') return;
              go(n.route);
            }}
          >
            <span className="circle" style={{ background: n.color }} aria-hidden="true" />
            <span className="circle-label">{n.label}</span>
          </button>
        ))}
      </nav>

      <div className="header-tools">
        <AiStatus />
        <AnalysisStatus />
        <AudioControls />
      </div>
    </header>
  );
}

/** 확인 화면 아래 줄: 서고 / 소재지 / AI 훈련 + 검색 */
export function SubNav() {
  const route = useRoute();
  if (sectionOf(route) !== 'view') return null;
  return (
    <div className="sub-nav">
      <nav className="text-switch" aria-label="확인">
        {SUB.map((s) => {
          const on = (s.on as readonly string[]).includes(route.name);
          return (
            <button
              key={s.label}
              type="button"
              className={on ? 'on' : ''}
              aria-pressed={on}
              onClick={() => {
                if (s.route.name === 'library') useUi.getState().clearSearch();
                go(s.route);
              }}
            >
              {s.label}
            </button>
          );
        })}
      </nav>
      <SearchBox route={route} />
    </div>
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

/** 엔진 표시 — ENGINE: GEMINI · gemini-3.5-flash-lite / ENGINE: OLLAMA. 오류는 API 가 준 말 그대로 (누르면 자세히) */
function AiStatus() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['state'], queryFn: api.state, refetchInterval: 15_000 });
  const { data: config } = useQuery({ queryKey: ['config'], queryFn: api.config, staleTime: 60_000 });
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
  const engine = config?.engineLabel ?? (ai ? (ai.model.toLowerCase().includes('gemini') ? `ENGINE: GEMINI · ${ai.model}` : 'ENGINE: OLLAMA') : 'ENGINE: …');
  const stateText = !ai
    ? '…'
    : paused
      ? 'PAUSED'
      : ai.state === 'not_running'
        ? 'OFF'
        : ai.state === 'model_missing'
          ? 'NO MODEL'
          : ai.state === 'error'
            ? 'ERROR'
            : 'READY';
  const errorText = ai && !ok ? ai.message : paused ? (data?.queue.pausedBecause ?? '') : '';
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
      <button type="button" className={`engine-badge${ok && !paused ? '' : ' bad'}`} onClick={() => setOpen((v) => !v)} aria-expanded={open} title={errorText || engine}>
        <span className="engine-name">{engine}</span>
        <span className="engine-state">
          {stateText}
          {failed > 0 && ` · FAIL ${failed}`}
        </span>
        {errorText && <span className="engine-error">{errorText}</span>}
      </button>
      {open && ai && (
        <div className="popover">
          <div className="eyebrow">{engine}</div>
          <h4>{ai.model}</h4>
          <p>
            {paused ? `${data?.queue.pausedBecause ?? ''} — 엔진이 다시 연결되면 10초 안에 저절로 이어서 분석합니다.` : ai.message}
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
