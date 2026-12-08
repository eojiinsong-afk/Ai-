import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api, AUDIO_EXT, type Book, fileUrl, ledgerUrl } from '../lib/api';
import { useCatalog } from '../lib/catalog-store';
import { showError, useUi } from '../lib/store';

/**
 * 서지 카드 — 청구기호 · 분류 · 3줄 초록 · 구조·물성 / 공간·동선 / 변형·사용흔적 / 소재지 / 채집 디테일 · 음성 원문.
 * 메모·음성을 붙이고 [통합 분석] 을 누르면 도판 전체 + 메모 + 음성을 한 번에 AI 에게 보낸다.
 */
export function BibCard({ book }: { book: Book }) {
  const qc = useQueryClient();
  const running = useCatalog((s) => !!s.running[book.id]) || book.dossierStatus === 'processing';
  const [memo, setMemo] = useState(book.memo);
  const saved = useRef(book.memo);
  const audioInput = useRef<HTMLInputElement>(null);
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
      useUi.getState().toast('통합 분석 시작 — 도판·메모·음성을 한 번에 보냅니다');
    } catch (err) {
      useCatalog.getState().setRunning(book.id, false);
      showError(err);
    }
  };
  const attach = async (f: File | undefined) => {
    if (!f) return;
    if (!AUDIO_EXT.test(f.name)) return useUi.getState().toast('음성은 .m4a · .mp3 · .wav 만 받습니다', 'error');
    try {
      await api.uploadAudio(book.id, f);
      refresh();
      useUi.getState().toast(`음성 메모 '${f.name}' 접수`);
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
        <span className="bib-class">{book.className ? `분류 540.${book.className}` : '분류 전'}</span>
      </header>
      {running ? (
        <p className="bib-status hot">
          <span className="spinner" /> 통합 분석 중 — 도판·메모·음성을 읽고 있습니다
        </p>
      ) : book.dossierStatus === 'failed' ? (
        <p className="bib-status bad">분석 실패 — {book.dossierError ?? ''}</p>
      ) : null}
      <ol className="bib-abstract">
        {d?.abstract.length ? d.abstract.slice(0, 3).map((l, i) => <li key={i}>{l}</li>) : <li className="empty">3줄 초록 — 통합 분석 전</li>}
      </ol>
      <dl className="bib-rows">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd className={v ? '' : 'empty'}>{v || '미기재'}</dd>
          </div>
        ))}
        <div>
          <dt>채집 디테일</dt>
          <dd className={d?.details.length ? 'bib-details' : 'empty'}>{d?.details.length ? d.details.map((t) => <i key={t}>{t}</i>) : '미기재'}</dd>
        </div>
      </dl>
      {d?.transcript && (
        <details className="bib-transcript">
          <summary>음성 원문</summary>
          <p>{d.transcript}</p>
        </details>
      )}
      <label className="bib-memo">
        <span>현장 메모</span>
        <textarea value={memo} rows={3} placeholder="현장에서 적은 메모 (디테일 이름을 적어 두면 도판 캡션에 자동으로 맞춰 붙습니다)" onChange={(e) => setMemo(e.target.value)} onBlur={() => void saveMemo()} />
      </label>
      <div className="bib-audio">
        {book.audioKey ? (
          <>
            <audio controls preload="none" src={fileUrl(book.audioKey)} />
            <button type="button" className="mini-btn" onClick={() => void api.removeAudio(book.id).then(refresh, showError)} title="음성 메모 떼기">
              ×
            </button>
          </>
        ) : (
          <button type="button" className="action-btn" onClick={() => audioInput.current?.click()}>
            ♪ 음성 메모 붙이기
          </button>
        )}
        <input ref={audioInput} type="file" hidden accept=".m4a,.mp3,.wav,.aac,audio/*" onChange={(e) => {
          void attach(e.target.files?.[0]);
          e.target.value = '';
        }} />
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
