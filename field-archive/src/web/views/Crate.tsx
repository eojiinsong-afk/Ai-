import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { PageHeading } from '../components/Shell';
import { type BookSummary, fileUrl } from '../lib/api';
import { createBookForLoose, dropOnLibrary, groupsFromPicked } from '../lib/drop-actions';
import { latDms } from '../lib/geo';
import { useBooks, useRecordNumbers, useRecordPlaces } from '../lib/queries';
import { kindLabel, pad, sortRecords } from '../lib/records';
import { go } from '../lib/router';
import { showError, useUi } from '../lib/store';

/** 01 CRATE — 레코드(=답사 폴더 한 개) 재킷 목록 */
export function Crate() {
  const qc = useQueryClient();
  const { data, isLoading } = useBooks();
  const numbers = useRecordNumbers();
  const places = useRecordPlaces();
  const [latestFirst, setLatestFirst] = useState(true);
  const [dragover, setDragover] = useState(false);
  const books = sortRecords(data?.books ?? [], latestFirst);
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
            <strong>{pad(books.length, 2)} RECORDS</strong>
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
        </div>
        <div className="right">
          <span className="eyebrow">SORT BY</span>
          <button className="sort-btn" type="button" onClick={() => setLatestFirst((v) => !v)}>
            {latestFirst ? 'LATEST FIRST ↕' : 'OLDEST FIRST ↕'}
          </button>
        </div>
      </div>

      {isLoading ? null : books.length === 0 ? (
        <div className="track-empty">NO RECORDS YET / DROP A FIELD FOLDER (YYYY.MM_TITLE) TO PRESS THE FIRST ONE</div>
      ) : (
        <div className="crate-grid" aria-label="Archive collections">
          {books.map((b) => (
            <CrateEntry key={b.id} book={b} no={numbers.get(b.id) ?? '···'} lat={places.get(b.id)?.center.lat ?? null} />
          ))}
        </div>
      )}
    </section>
  );
}

/** LP 재킷 한 장: 마우스를 올리면 검은 판이 오른쪽으로 미끄러져 나온다 */
function CrateEntry({ book, no, lat }: { book: BookSummary; no: string; lat: number | null }) {
  const open = () => go({ name: 'book', id: book.id });
  const busy = book.pendingCount;
  const done = book.photoCount - busy;
  const sub = busy > 0 ? `ANALYZING / ${busy} LEFT` : book.failedCount > 0 ? `FAIL ${book.failedCount} / RETRY IN TRACKS` : `${book.category === '전시' ? 'EXHIBITION' : 'ARCHITECTURE'} / FIELD RECORD`;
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
      <div className="jacket-stage" data-lock="" data-lock-label={`LOCK / REC-${no} / ${book.title}`}>
        <div className="vinyl-disc" aria-hidden="true">
          <span className="vinyl-label">FAR / {no}</span>
        </div>
        <div className="jacket-cover">
          {book.coverPhoto ? <img src={fileUrl(book.coverPhoto.thumbKey)} alt={`${book.title} archive cover`} loading="lazy" /> : <div className="cover-blank">NO TRACKS</div>}
          <span className="cover-corner tl" />
          <span className="cover-corner tr" />
          <span className="cover-corner bl" />
          <span className="cover-corner br" />
          <div className="cover-top">
            <span className="cover-index">{no}</span>
            <span className="cover-domain">{kindLabel(book.category)}</span>
          </div>
          <span className="cover-coordinate">{lat !== null ? latDms(lat) : 'NO COORD'} / FIELD NOTE</span>
          <div className="cover-title">{book.title}</div>
          <div className="cover-bottom">
            <div className="cover-date">
              <strong>{book.visitYm ?? '----.--'}</strong>
              <span>{sub}</span>
            </div>
            <div className="cover-tracks">
              TRACKS
              <br />
              <strong>{pad(book.photoCount, 2)}</strong>
            </div>
          </div>
          {busy > 0 && (
            <div className="cover-progress" title={`분석 ${done}/${book.photoCount}`}>
              <i style={{ width: `${(done / Math.max(1, book.photoCount)) * 100}%` }} />
            </div>
          )}
        </div>
      </div>
      <div className="crate-entry-meta">
        <span>
          <strong>
            {book.visitYm ?? '----.--'}_{book.title}
          </strong>
        </span>
        <span className="open-record">OPEN ↗</span>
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
