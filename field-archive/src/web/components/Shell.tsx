import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { DEMO_NOTICE_STOPPED, reloadAfterDemoReset, takeDemoNotice } from '../lib/demo';
import { queueProgress } from '../lib/records';
import { useCatalog } from '../lib/catalog-store';
import { useBooks } from '../lib/queries';
import { go, useRoute } from '../lib/router';
import { useKeys } from '../lib/keys-store';
import { useTray } from '../lib/tray-store';
import { CatalogStrip } from './Catalog';
import { showError, useUi } from '../lib/store';
import { useAudio } from '../lib/sound';

/**
 * 13단계 머리 — 아주 얇게: ARCHIVIST 글자 상표 + 분류 색인(540.○○) + 검색.
 * 엔진·AI 훈련·소리·개수는 아래 고정 상태 줄(StatusBar)로 내렸다.
 */
export function Header() {
  return (
    <header className="ws-head">
      <a
        className="ws-brand"
        href="#/"
        aria-label="ARCHIVIST 처음 화면"
        onClick={() => {
          useUi.getState().clearSearch();
          useCatalog.getState().setFilter(null);
        }}
      >
        ARCHIVIST
      </a>
      <span className="ws-sub">건축답사 마이크로필름 서고</span>
      <CatalogStrip />
      <SearchBox />
    </header>
  );
}

/** 아래 고정 상태 줄: 엔진(오류 그대로) · 분석 진행 · 개수 · [AI 훈련] · 소리 · 시연 초기화 */
export function StatusBar() {
  const route = useRoute();
  const { data } = useBooks();
  const places = useQuery({ queryKey: ['places'], queryFn: api.places });
  const tray = useTray((s) => s.entries.length);
  const books = data?.books ?? [];
  const photos = books.reduce((n, b) => n + b.photoCount, 0);
  return (
    <footer className="status-bar">
      <AiStatus />
      <AnalysisStatus />
      <span className="sb-counts" title="문헌철 · 도판 · 좌표 · 출력 바구니">
        FILES {pad2(books.length)} · PLATES {pad2(photos)} · GEO {pad2(places.data?.places.length ?? 0)}/{pad2(books.length)} · BASKET {pad2(tray)}
      </span>
      <span className="sb-spacer" />
      <KeysButton />
      <button type="button" className={`sb-btn${route.name === 'training' ? ' on' : ''}`} onClick={() => go({ name: 'training' })} aria-haspopup="dialog">
        AI 훈련
      </button>
      <AudioControls />
      <DemoReset />
    </footer>
  );
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** [키 설정] — 키가 빠져 있으면 빨간 점과 함께 무엇이 없는지 */
function KeysButton() {
  const { data } = useQuery({ queryKey: ['config'], queryFn: api.config, staleTime: 60_000 });
  const open = useKeys((s) => s.open);
  const show = useKeys((s) => s.show);
  const missing = data ? [!data.geminiKeySet && 'GEMINI', !data.kakaoKeySet && 'KAKAO'].filter(Boolean) : [];
  return (
    <button
      type="button"
      className={`sb-btn keys-btn${open ? ' on' : ''}${missing.length ? ' warn' : ''}`}
      onClick={show}
      aria-haspopup="dialog"
      title={missing.length ? `${missing.join(' · ')} 키가 없습니다 — 눌러서 넣기` : 'Gemini · 카카오 키 설정'}
    >
      {missing.length ? <i className="keys-dot" aria-hidden="true" /> : null}키 설정{missing.length ? ' · NO KEY' : ''}
    </button>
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
function SearchBox() {
  const q = useUi((s) => s.q);
  const setQ = useUi((s) => s.setQ);
  const clear = useUi((s) => s.clearSearch);
  const [text, setText] = useState(q);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => setText(q), [q]);
  useEffect(() => {
    const t = setTimeout(() => {
      setQ(text);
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
        placeholder="SEARCH / 청구기호·키워드·지명"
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

/** 엔진 표시 — ENGINE: GEMINI · gemini-3.5-flash-lite. 오류는 Google 이 준 말 그대로 (누르면 자세히) */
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
  const engine = config?.engineLabel ?? (ai ? `ENGINE: GEMINI · ${ai.model}` : 'ENGINE: …');
  const noKey = ai?.state === 'no_key';
  const stateText = !ai
    ? '…'
    : noKey
      ? 'NO KEY'
      : paused
        ? 'PAUSED'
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
            {paused ? `${data?.queue.pausedBecause ?? ''} — 키를 고치면 바로 이어서 분석합니다 (사진은 대기로 남아 있음).` : ai.message}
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
            <button type="button" className="action-btn" disabled={busy || !ok} onClick={() => run(api.warmup, 'Gemini 연결을 확인했습니다')}>
              {busy && <span className="spinner" />}CHECK
            </button>
            {(!ok || paused) && (
              <button
                type="button"
                className="action-btn signal-btn"
                onClick={() => {
                  setOpen(false);
                  useKeys.getState().show();
                }}
              >
                키 설정
              </button>
            )}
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
