import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { PageHeading } from '../components/Shell';
import { Jacket } from '../components/Jacket';
import { RecordCrate } from '../components/RecordCrate';
import type { BookSummary } from '../lib/api';
import { type CrateDomain, type CrateView, filterRecords } from '../lib/crate';
import { useCratePrefs } from '../lib/crate-prefs';
import { createBookForLoose, dropOnLibrary, groupsFromPicked } from '../lib/drop-actions';
import { useBooks, useRecordNumbers, useRecordPlaces } from '../lib/queries';
import { pad, sortRecords } from '../lib/records';
import { go } from '../lib/router';
import { useTray } from '../lib/tray-store';
import { showError, useUi } from '../lib/store';

const DOMAINS: ReadonlyArray<[CrateDomain, string]> = [
  ['all', 'ALL'],
  ['arch', 'ARCH'],
  ['exh', 'EXH'],
];
const VIEWS: ReadonlyArray<[CrateView, string]> = [
  ['crate', 'CRATE'],
  ['grid', 'GRID'],
];

/** 01 CRATE — 레코드(=답사 폴더 한 개) 재킷 목록 */
export function Crate() {
  const qc = useQueryClient();
  const { data, isLoading } = useBooks();
  const numbers = useRecordNumbers();
  const places = useRecordPlaces();
  const [latestFirst, setLatestFirst] = useState(true);
  const [dragover, setDragover] = useState(false);
  const view = useCratePrefs((s) => s.view);
  const domain = useCratePrefs((s) => s.domain);
  const all = data?.books ?? [];
  const books = sortRecords(filterRecords(all, domain), latestFirst);
  const lats = new Map([...places].map(([id, p]) => [id, p.center.lat]));
  const folderInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const picked = (list: FileList | null) => {
    if (!list?.length) return;
    void dropOnLibrary(qc, groupsFromPicked(list));
  };

  return (
    <section className="screen" aria-label="CRATE">
      <PageHeading
        kicker="FIELD LIBRARY / VOLUME 026"
        title="THE"
        accent="CRATE"
        after=" INDEX"
        right={
          <div className="heading-index">
            <span>ARCHIVE STATUS</span>
            <i className="index-rule" />
            <strong>{pad(all.length, 2)} RECORDS</strong>
          </div>
        }
      />

      {/* 창 어디에 놓아도 받지만, 이 칸 위에서는 시안처럼 다홍으로 반응 */}
      <div
        className={`dropzone${dragover ? ' dragover' : ''}`}
        aria-label="Drop photos here to import"
        onDragEnter={() => setDragover(true)}
        onDragOver={() => setDragover(true)}
        onDragLeave={() => setDragover(false)}
        onDrop={() => setDragover(false)}
      >
        <div className="drop-copy">
          <span className="drop-icon" aria-hidden="true">
            ＋
          </span>
          <div>
            <div className="drop-title">
              DROP YOUR PHOTOS <span className="signal">(YYYY.MM_TITLE)</span>
            </div>
            <div className="drop-sub">IMAGE INTAKE / JPG · PNG · HEIC · DNG · ONE FOLDER = ONE RECORD</div>
          </div>
        </div>
        <div className="drop-actions">
          <button className="action-btn" type="button" onClick={() => folderInput.current?.click()}>
            <span className="mini-cross" />
            SELECT FOLDER
          </button>
          <button className="action-btn primary" type="button" onClick={() => fileInput.current?.click()}>
            <span className="mini-cross" />
            SELECT FILES
          </button>
          <input
            ref={folderInput}
            type="file"
            hidden
            multiple
            {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
            onChange={(e) => {
              picked(e.target.files);
              e.target.value = '';
            }}
          />
          <input
            ref={fileInput}
            type="file"
            hidden
            multiple
            accept="image/*,.heic,.heif,.dng"
            onChange={(e) => {
              picked(e.target.files);
              e.target.value = '';
            }}
          />
        </div>
      </div>

      <LoosePrompt onCreate={(name) => createBookForLoose(qc, name)} />

      <div className="crate-toolbar">
        <div className="left">
          <span className="label">01 / COLLECTIONS</span>
          <span className="count">{pad(books.length, 2)}</span>
          <div className="filter-tabs" role="radiogroup" aria-label="Domain">
            {DOMAINS.map(([d, label]) => (
              <button key={d} type="button" role="radio" aria-checked={domain === d} className={`filter-tab${domain === d ? ' active' : ''}`} onClick={() => useCratePrefs.getState().setDomain(d)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="right">
          <span className="eyebrow">SORT BY</span>
          <button className="sort-btn" type="button" onClick={() => setLatestFirst((v) => !v)}>
            {latestFirst ? 'LATEST FIRST ↕' : 'OLDEST FIRST ↕'}
          </button>
          <div className="view-switch" role="radiogroup" aria-label="View">
            {VIEWS.map(([v, label]) => (
              <button key={v} type="button" role="radio" aria-checked={view === v} className={view === v ? 'active' : ''} onClick={() => useCratePrefs.getState().setView(v)}>
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {isLoading ? null : all.length === 0 ? (
        <div className="track-empty">NO RECORDS YET / DROP A FIELD FOLDER (YYYY.MM_TITLE) TO PRESS THE FIRST ONE</div>
      ) : books.length === 0 ? (
        <div className="track-empty">NO {domain === 'arch' ? 'ARCHITECTURE' : 'EXHIBITION'} RECORDS IN THIS CRATE</div>
      ) : view === 'crate' ? (
        <RecordCrate books={books} numbers={numbers} lats={lats} />
      ) : (
        <div className="crate-grid" aria-label="Archive collections">
          {books.map((b) => (
            <CrateEntry key={b.id} book={b} no={numbers.get(b.id) ?? '···'} lat={lats.get(b.id) ?? null} />
          ))}
        </div>
      )}
    </section>
  );
}

/** GRID 보기의 LP 재킷 한 장: 마우스를 올리면 검은 판이 오른쪽으로 미끄러져 나온다 */
function CrateEntry({ book, no, lat }: { book: BookSummary; no: string; lat: number | null }) {
  const open = () => go({ name: 'book', id: book.id });
  return (
    <article
      className="crate-entry"
      tabIndex={0}
      role="button"
      aria-label={`Open ${book.title} record`}
      data-book={book.title}
      onClick={open}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open();
        }
      }}
    >
      <Jacket book={book} no={no} lat={lat} />
      <div className="crate-entry-meta">
        <span>
          <strong>
            {book.visitYm ?? '----.--'}_{book.title}
          </strong>
        </span>
        <span className="entry-tools">
          <button
            type="button"
            className="entry-tray"
            disabled={book.photoCount === 0}
            onClick={(e) => {
              e.stopPropagation();
              void useTray.getState().addRecords([book.id]);
            }}
            onKeyDown={(e) => e.stopPropagation()}
            title="레코드 전체 담기"
          >
            + TRAY
          </button>
          <span className="open-record">OPEN ↗</span>
        </span>
      </div>
    </article>
  );
}

/** 폴더 없이 놓은 사진: 레코드 이름을 물어본다 (촬영 날짜로 "2026.03 답사" 제안) */
function LoosePrompt({ onCreate }: { onCreate: (name: string) => Promise<void> }) {
  const loose = useUi((s) => s.loose);
  const setLoose = useUi((s) => s.setLoose);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [lastSuggestion, setLastSuggestion] = useState<string | null>(null);
  if (!loose) return null;
  if (loose.suggestion !== lastSuggestion) {
    setLastSuggestion(loose.suggestion);
    setName(loose.suggestion);
  }
  const submit = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      await onCreate(name.trim());
    } catch (err) {
      showError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="name-prompt"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <span className="eyebrow section-kicker">NEW RECORD / {pad(loose.files.length, 2)} TRACKS</span>
      <input
        className="add-tag-input"
        autoFocus
        value={name}
        placeholder="YYYY.MM_TITLE"
        onChange={(e) => setName(e.target.value)}
        onFocus={(e) => e.target.select()}
        onKeyDown={(e) => e.key === 'Escape' && setLoose(null)}
        aria-label="새 레코드 이름"
      />
      <button type="submit" className="action-btn signal-btn" disabled={busy || !name.trim()}>
        {busy && <span className="spinner" />}PRESS RECORD ↵
      </button>
      <button type="button" className="action-btn" onClick={() => setLoose(null)}>
        CANCEL
      </button>
    </form>
  );
}
