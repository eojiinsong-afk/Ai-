import { useEffect, useMemo, useState } from 'react';
import { groupByRecord, planPages } from '../../server/export/layout';
import { api, fileUrl, ledgerUrl } from '../lib/api';
import { useBooks } from '../lib/queries';
import { pad } from '../lib/records';
import { showError, useUi } from '../lib/store';
import { autoTitle, formatBytes, groupEntries } from '../lib/tray';
import { useTray } from '../lib/tray-store';

/** 화면 맨 아래 공유 트레이: 바 → (OPEN) 패널 → (MAKE PDF) 완료 창 */
export function Tray() {
  const entries = useTray((s) => s.entries);
  const open = useTray((s) => s.open);
  const done = useTray((s) => s.done);
  const keywords = useTray((s) => s.keywords);
  const customTitle = useTray((s) => s.customTitle);
  const busy = useTray((s) => s.busy);
  const { data: booksData, isSuccess } = useBooks();
  const titles = useMemo(() => new Map((booksData?.books ?? []).map((b) => [b.id, b])), [booksData]);
  const groups = useMemo(() => groupEntries(entries), [entries]);
  const title = customTitle ?? autoTitle(keywords, groups.map((g) => titles.get(g.bookId)?.title ?? ''));
  const visible = entries.length > 0 || open;

  // 지워진 레코드의 사진은 트레이에서도 뺀다
  useEffect(() => {
    if (isSuccess && booksData) useTray.getState().prune((e) => titles.has(e.bookId));
  }, [isSuccess, booksData, titles]);
  useEffect(() => {
    document.body.classList.toggle('tray-on', visible);
    return () => document.body.classList.remove('tray-on');
  }, [visible]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !useTray.getState().done && useTray.getState().setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!visible && !done) return null;
  const t = useTray.getState();
  return (
    <>
      {open && <div className="tray-scrim" onMouseDown={() => t.setOpen(false)} />}
      <section className={`tray${open ? ' open' : ''}`} aria-label="열람·복사함">
        {open && <TrayPanel title={title} titles={titles} />}
        <div className="tray-bar">
          <button type="button" className="tray-label" onClick={() => t.setOpen(!open)} aria-expanded={open}>
            <span className="tray-mark" aria-hidden="true" />
            <span className="eyebrow">열람·복사함</span>
            <strong>{pad(entries.length, 2)}</strong>
            <span className="tray-unit">
              도판 · 문헌철 {pad(groups.length, 2)}
            </span>
          </button>
          <div className="tray-strip" aria-hidden="true">
            {entries.slice(-8).map((e) => (
              <img key={e.id} src={fileUrl(e.thumbKey)} alt="" />
            ))}
          </div>
          <div className="tray-actions">
            <button type="button" className="action-btn" onClick={() => t.setOpen(!open)}>
              {open ? 'CLOSE ▾' : 'OPEN ▴'}
            </button>
            <button type="button" className="action-btn signal-btn" disabled={!entries.length || busy} onClick={() => void t.makePdf(title)}>
              {busy ? <span className="spinner" /> : <span className="mini-cross" />}
              {busy ? 'PDF 인쇄 중…' : '마이크로피시 PDF'}
            </button>
            <a className={`action-btn${entries.length ? '' : ' disabled'}`} href={entries.length ? ledgerUrl({ photos: entries.map((e) => e.id) }) : undefined} download aria-disabled={!entries.length} title="담은 도판이 속한 문헌철의 기록대장 CSV">
              ⤓ CSV
            </a>
            <button type="button" className="action-btn" disabled={!entries.length} onClick={() => t.clear()} title="열람·복사함 비우기">
              비우기
            </button>
          </div>
        </div>
      </section>
      {done && <PdfReady />}
    </>
  );
}

function TrayPanel({ title, titles }: { title: string; titles: Map<string, { title: string; visitYm: string | null }> }) {
  const entries = useTray((s) => s.entries);
  const keywords = useTray((s) => s.keywords);
  const customTitle = useTray((s) => s.customTitle);
  const perPage = useTray((s) => s.perPage);
  const theme = useTray((s) => s.theme);
  const t = useTray.getState();
  const groups = groupEntries(entries);
  const pages = planPages(groupByRecord(entries), perPage).length;
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const dragBook = entries.find((e) => e.id === dragId)?.bookId;

  return (
    <div className="tray-panel">
      <div className="tray-settings">
        <label className="tray-field wide">
          <span className="meta-key">COVER TITLE</span>
          <input className="add-tag-input" value={title} onChange={(e) => t.setTitle(e.target.value)} aria-label="표지 제목" />
          {customTitle !== null && (
            <button type="button" className="filter-tab" onClick={() => t.setTitle(null)} title="담은 키워드·장소로 다시 만들기">
              AUTO ↺
            </button>
          )}
        </label>
        <div className="tray-field">
          <span className="meta-key">KEYWORDS</span>
          <div className="tag-list">
            {keywords.length === 0 && <span className="muted">—</span>}
            {keywords.map((k) => (
              <button key={k} type="button" className="tag-chip" onClick={() => t.removeKeyword(k)} title="표지에서 빼기">
                {k} ×
              </button>
            ))}
          </div>
        </div>
        <div className="tray-field">
          <span className="meta-key">LAYOUT</span>
          <div className="view-switch" role="radiogroup" aria-label="한 페이지에 몇 장">
            {([1, 2, 4] as const).map((n) => (
              <button key={n} type="button" role="radio" aria-checked={perPage === n} className={perPage === n ? 'active' : ''} onClick={() => t.setPerPage(n)}>
                {n} / PAGE
              </button>
            ))}
          </div>
        </div>
        <div className="tray-field">
          <span className="meta-key">PAPER</span>
          <div className="view-switch" role="radiogroup" aria-label="종이">
            {(['light', 'dark'] as const).map((th) => (
              <button key={th} type="button" role="radio" aria-checked={theme === th} className={theme === th ? 'active' : ''} onClick={() => t.setTheme(th)}>
                {th.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
        <div className="tray-estimate">
          A4 / ≈ {pad(pages, 2)} PAGES
          <small>{groups.length > 1 ? '표지 · 차례 · 서지 카드 · 도판' : '표지 → 서지 카드 → 도판'}</small>
        </div>
      </div>

      <div className="tray-groups">
        {groups.length === 0 && <div className="track-empty">열람·복사함이 비어 있습니다 / 도판 카드의 + 나 ‘문헌철 전체 담기’ 로 담아 보세요</div>}
        {groups.map((g, gi) => {
          const b = titles.get(g.bookId);
          return (
            <div key={g.bookId} className="tray-group">
              <div className="tray-group-head">
                <span className="ledger-no">{pad(gi + 1, 2)}</span>
                <strong>{b?.title ?? 'PROJECT'}</strong>
                <span className="muted">
                  {b?.visitYm ?? 'UNDATED'} / {pad(g.entries.length, 2)} PHOTOS
                </span>
                <span className="tray-group-tools">
                  <button type="button" onClick={() => t.moveGroup(g.bookId, -1)} disabled={gi === 0} aria-label="위로">
                    ▲
                  </button>
                  <button type="button" onClick={() => t.moveGroup(g.bookId, 1)} disabled={gi === groups.length - 1} aria-label="아래로">
                    ▼
                  </button>
                  <button type="button" onClick={() => t.removeGroup(g.bookId)} aria-label="이 프로젝트 빼기">
                    ×
                  </button>
                </span>
              </div>
              <div className="tray-thumbs">
                {g.entries.map((e, i) => (
                  <div
                    key={e.id}
                    className={`tray-thumb${dragId === e.id ? ' dragging' : ''}${overId === e.id && dragId !== e.id ? ' over' : ''}`}
                    draggable
                    onDragStart={(ev) => {
                      setDragId(e.id);
                      ev.dataTransfer.effectAllowed = 'move';
                      ev.dataTransfer.setData('text/plain', e.id);
                    }}
                    onDragOver={(ev) => {
                      if (!dragId || dragBook !== e.bookId) return;
                      ev.preventDefault();
                      setOverId(e.id);
                    }}
                    onDrop={(ev) => {
                      ev.preventDefault();
                      if (dragId) t.move(dragId, e.id);
                      setDragId(null);
                      setOverId(null);
                    }}
                    onDragEnd={() => {
                      setDragId(null);
                      setOverId(null);
                    }}
                    title={e.title || e.filename}
                  >
                    <img src={fileUrl(e.thumbKey)} alt={e.title || e.filename} draggable={false} />
                    <span className="tray-thumb-no">{pad(i + 1, 2)}</span>
                    <button type="button" className="tray-thumb-x" onClick={() => t.remove([e.id])} aria-label="빼기">
                      ×
                    </button>
                    <span className="tray-thumb-title">{e.title || e.filename}</span>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** 다 만들었을 때: AirDrop·공유 / Finder 에서 보기 / PDF 열기 */
function PdfReady() {
  const done = useTray((s) => s.done)!;
  const [busy, setBusy] = useState(false);
  const close = () => useTray.getState().closeDone();
  const share = async () => {
    if (!done.share) return;
    try {
      await navigator.share({ files: [done.share], title: done.title });
    } catch (err) {
      if ((err as Error).name !== 'AbortError') showError(err);
    }
  };
  const reveal = async () => {
    setBusy(true);
    try {
      await api.revealExport(done.file);
      useUi.getState().toast('Finder 에서 PDF 를 골라 두었습니다 — 공유 ▸ AirDrop');
    } catch (err) {
      showError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal pdf-ready" role="dialog" aria-modal="true" aria-label="PDF READY">
        <div className="pdf-ready-head">
          <span className="eyebrow">PDF READY / DATA/EXPORTS</span>
          <span className="pdf-ready-stats">
            {pad(done.tracks, 2)} PHOTOS · {pad(done.pages, 2)} PAGES · {formatBytes(done.bytes)}
          </span>
        </div>
        <h4>{done.title}</h4>
        <div className="pdf-ready-file">{done.file}</div>
        <div className="pdf-ready-actions">
          {done.share && (
            <button type="button" className="action-btn signal-btn" onClick={() => void share()} autoFocus>
              <span className="mini-cross" />
              AIRDROP · 공유
            </button>
          )}
          <button type="button" className={`action-btn${done.share ? '' : ' signal-btn'}`} onClick={() => void reveal()} disabled={busy}>
            {busy && <span className="spinner" />}
            FINDER 에서 보기
          </button>
          <a className="action-btn" href={done.url} target="_blank" rel="noreferrer">
            PDF 열기 ↗
          </a>
          <a className="action-btn" href={`${done.url}?download=1`} download={done.file}>
            내려받기
          </a>
        </div>
        <p className="pdf-ready-hint">{done.share ? 'AIRDROP · 공유 → 맥 공유 창에서 AirDrop 을 고르세요.' : 'FINDER 에서 보기 → 골라진 PDF 를 AirDrop 으로 끌어다 놓거나, 공유 ▸ AirDrop.'}</p>
        <div className="row">
          <button type="button" className="btn" onClick={close}>
            CLOSE
          </button>
        </div>
      </div>
    </div>
  );
}
