import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api, type Book, fileUrl, ledgerUrl } from '../lib/api';
import { GeoInput } from './GeoInput';
import type { AnnotateContext } from '../lib/annotate';
import { snippetsOf } from '../lib/snippet';
import { Marked, useMarkContext } from './Marked';
import { type Recording, Recorder } from './Recorder';
import { useCatalog } from '../lib/catalog-store';
import { showError, useUi } from '../lib/store';
import { useWorkspace } from '../lib/workspace';

/**
 * 서지 카드 — 청구기호 · 분류 · 3줄 초록 · 구조·물성 / 공간·동선 / 변형·사용흔적 / 소재지 / 채집 디테일 · 음성 원문.
 * 메모·음성을 붙이고 [통합 분석] 을 누르면 도판 전체 + 메모 + 음성을 한 번에 AI 에게 보낸다.
 */
export function BibCard({ book }: { book: Book }) {
  const qc = useQueryClient();
  const running = useCatalog((s) => !!s.running[book.id]) || book.dossierStatus === 'processing';
  const [memo, setMemo] = useState(book.memo);
  const saved = useRef(book.memo);
  const [sending, setSending] = useState(false);
  const [editMemo, setEditMemo] = useState(false);
  const ctx = useMarkContext(book);
  useEffect(() => {
    setMemo(book.memo);
    saved.current = book.memo;
  }, [book.id, book.memo]);
  const d = book.dossier;

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['books'] });
    void qc.invalidateQueries({ queryKey: ['book', book.id] });
  };
  const saveMemo = async () => {
    if (memo === saved.current) return;
    try {
      await api.setMemo(book.id, memo);
      saved.current = memo;
      refresh();
    } catch (err) {
      showError(err);
    }
  };
  const analyze = async () => {
    try {
      await saveMemo();
      useCatalog.getState().setRunning(book.id, true);
      await api.startDossier(book.id);
      useUi.getState().toast('통합 분석 시작');
    } catch (err) {
      useCatalog.getState().setRunning(book.id, false);
      showError(err);
    }
  };
  /** 녹음이 끝나면 바로 이 문헌철에 붙인다 (예전 음성은 바뀜) */
  const attach = async (r: Recording) => {
    setSending(true);
    try {
      await api.uploadRecording(book.id, r.blob, r.mime);
      refresh();
      useUi.getState().toast(`녹음 ${Math.round(r.seconds)}초 접수`);
    } catch (err) {
      showError(err);
    } finally {
      setSending(false);
    }
  };
  const saveGeo = async (body: { lat: number; lng: number } | { clear: true }) => {
    try {
      await api.setGeo(book.id, body);
      refresh();
      void qc.invalidateQueries({ queryKey: ['places'] });
      useUi.getState().toast('clear' in body ? '좌표를 지웠습니다 (사진 GPS 로 돌아감)' : `좌표 저장 — ${body.lat.toFixed(5)}, ${body.lng.toFixed(5)} (지도에 바로 찍힘)`);
    } catch (err) {
      showError(err);
    }
  };

  const rows: Array<[string, string]> = [
    ['구조·물성', d?.structure ?? ''],
    ['공간·동선', d?.circulation ?? ''],
    ['변형·사용흔적', d?.alteration ?? ''],
    ['소재지', d?.location ?? ''],
  ];

  return (
    <section className={`bib-card vf${running ? ' running' : ''}`} aria-label="서지 카드">
      <i className="vf-tick" aria-hidden="true" />
      <header className="bib-head">
        <span className="bib-call">{book.callNumber ?? '540.미분류'}</span>
        <ClassPicker book={book} />
      </header>
      {running ? (
        <p className="bib-status hot">
          <span className="spinner" /> 통합 분석 중 — 도판·메모·음성을 읽고 있습니다
        </p>
      ) : book.dossierStatus === 'failed' ? (
        <p className="bib-status bad">분석 실패 — {book.dossierError ?? ''}</p>
      ) : null}
      <ol className="bib-abstract">
        {d?.abstract.length ? (
          d.abstract.slice(0, 3).map((l, i) => (
            <li key={i}>
              <Marked text={l} ctx={ctx} />
            </li>
          ))
        ) : (
          <li className="empty">3줄 초록 — 통합 분석 전</li>
        )}
      </ol>
      <VoiceBlock book={book} transcript={d?.transcript ?? ''} ctx={ctx} />
      <dl className="bib-rows">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd className={v ? '' : 'empty'}>{v ? <Marked text={v} ctx={ctx} /> : '미기재'}</dd>
          </div>
        ))}
        <div>
          <dt>채집 디테일</dt>
          <dd className={d?.details.length ? 'bib-details' : 'empty'}>{d?.details.length ? d.details.map((t) => <i key={t}>{t}</i>) : '미기재'}</dd>
        </div>
      </dl>
      <div className="bib-memo">
        <span>현장 메모 / FIELD NOTES</span>
        {editMemo || !memo.trim() ? (
          <textarea
            value={memo}
            rows={3}
            autoFocus={editMemo}
            placeholder="메모"
            onChange={(e) => setMemo(e.target.value)}
            onBlur={() => {
              setEditMemo(false);
              void saveMemo();
            }}
            aria-label="현장 메모"
          />
        ) : (
          <button type="button" className="marked-view" onClick={() => setEditMemo(true)} title="눌러서 고치기">
            <Marked text={memo} ctx={ctx} />
          </button>
        )}
      </div>
      <div className="bib-audio">
        <span className="bib-label">녹음</span>
        {book.audioKey && (
          <div className="bib-audio-now">
            <audio controls preload="none" src={fileUrl(book.audioKey)} />
            <button type="button" className="text-btn" onClick={() => void api.removeAudio(book.id).then(refresh, showError)} title="녹음 떼기">
              떼기
            </button>
          </div>
        )}
        <Recorder busy={sending} keepPlayback={false} onRecorded={(r) => void attach(r)} onTranscript={(t) => setMemo((m) => (m.trim() ? `${m.trim()}\n${t}` : t))} />
      </div>
      <div className="bib-geo">
        <span className="bib-label">좌표</span>
        <GeoInput value={book.geo} onSave={(ll) => saveGeo(ll)} onClear={book.geo ? () => saveGeo({ clear: true }) : undefined} onMapPick={() => useWorkspace.getState().setPickFor(book.id)} />
      </div>
      <div className="bib-actions">
        <button type="button" className="action-btn signal-btn" onClick={() => void analyze()} disabled={running}>
          {running && <span className="spinner" />}
          {book.dossierStatus === 'done' ? '통합 분석 다시' : '통합 분석'}
        </button>
        <a className="action-btn" href={ledgerUrl({ books: [book.id] })} download>
          ⤓ CSV
        </a>
      </div>
    </section>
  );
}

/** 17단계: [분류 540.○○] 을 누르면 기존 분류에서 고르거나 새 이름을 적어 새 분류를 만든다 */
function ClassPicker({ book }: { book: Book }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(book.className ?? '');
  const [busy, setBusy] = useState(false);
  const catalog = useQuery({ queryKey: ['catalog'], queryFn: api.catalog, staleTime: 10_000, enabled: open });
  const listId = `classes-${book.id}`;
  useEffect(() => setName(book.className ?? ''), [book.className]);
  const save = async () => {
    const v = name.trim();
    if (!v || v === book.className) return setOpen(false);
    setBusy(true);
    try {
      const r = await api.setClass(book.id, v);
      setOpen(false);
      useUi.getState().toast(r.newClass ? `새 분류 540.${r.newClass}` : `분류 540.${r.book.className}`);
      for (const k of ['books', 'catalog', 'places']) void qc.invalidateQueries({ queryKey: [k] });
      void qc.invalidateQueries({ queryKey: ['book', book.id] });
    } catch (err) {
      showError(err);
    } finally {
      setBusy(false);
    }
  };
  if (!open)
    return (
      <button type="button" className="bib-class class-pick" onClick={() => setOpen(true)} title="분류 바꾸기 · 새 분류 만들기">
        {book.className ? `분류 540.${book.className}` : '분류 전'} ▾
      </button>
    );
  return (
    <form
      className="class-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <span className="bib-class">540.</span>
      <input autoFocus list={listId} value={name} maxLength={12} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setOpen(false)} aria-label="분류 이름" />
      <datalist id={listId}>
        {catalog.data?.classes.map((c) => <option key={c.name} value={c.name} />)}
      </datalist>
      <button type="submit" className="col-tool" disabled={busy}>
        {busy ? '…' : '저장'}
      </button>
      <button type="button" className="col-tool" onClick={() => setOpen(false)}>
        ×
      </button>
    </form>
  );
}

/** 18단계: 초록 바로 아래 — [▶ 현장 음성 재생] + 받아쓴 글(YAMP 표시). 검색어가 있으면 맞은 대목을 먼저 보여 준다 */
function VoiceBlock({ book, transcript, ctx }: { book: Book; transcript: string; ctx: AnnotateContext }) {
  const q = useUi((s) => s.q).trim();
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  if (!book.audioKey && !transcript) return null;
  const hits = q && transcript ? snippetsOf(transcript, q, 3) : [];
  return (
    <div className="bib-voice">
      {book.audioKey && (
        <>
          <button
            type="button"
            className="voice-play"
            onClick={() => {
              const a = audio.current;
              if (!a) return;
              if (a.paused) void a.play();
              else a.pause();
            }}
            aria-pressed={playing}
          >
            {playing ? '■ 재생 중지' : '▶ 현장 음성 재생'}
          </button>
          <audio ref={audio} preload="none" src={fileUrl(book.audioKey)} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} />
        </>
      )}
      {hits.length > 0 && (
        <ul className="voice-hits" aria-label="검색어가 나온 대목">
          {hits.map((h, i) => (
            <li key={i}>
              {h.pre}
              <mark>{h.hit}</mark>
              {h.post}
            </li>
          ))}
        </ul>
      )}
      {transcript && (
        <p className="voice-text">
          <Marked text={transcript} ctx={ctx} />
        </p>
      )}
    </div>
  );
}
