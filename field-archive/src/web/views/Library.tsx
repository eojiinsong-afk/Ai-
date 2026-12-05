import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { IconFolder } from '../components/Icons';
import { api, type BookSummary, fileUrl } from '../lib/api';
import { domainLabel } from '../lib/format';
import { createBookForLoose, dropOnLibrary, groupsFromPicked } from '../lib/drop-actions';
import { bookHref } from '../lib/router';
import { showError, useUi } from '../lib/store';

export function Library() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['books'], queryFn: api.books });
  const books = data?.books ?? [];
  const totalPhotos = books.reduce((n, b) => n + b.photoCount, 0);
  const folderInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const picked = (list: FileList | null) => {
    if (!list?.length) return;
    void dropOnLibrary(qc, groupsFromPicked(list));
  };

  return (
    <>
      <section className="hero">
        <div>
          <div className="eyebrow">Field Archive Books</div>
          <h1>
            답사의 기억을
            <br />한 권의 <em>책</em>으로.
          </h1>
        </div>
        <div className="stats">
          <div>
            <b>{books.length}</b>
            <span>BOOKS</span>
          </div>
          <div>
            <b>{totalPhotos.toLocaleString()}</b>
            <span>PHOTOS</span>
          </div>
        </div>
      </section>

      <div className="dropzone">
        <div className="drop-icon">
          <IconFolder size={26} />
        </div>
        <h3>
          DROP YOUR PHOTOS <span className="fmt">(YYYY.MM_TITLE)</span>
        </h3>
        <div className="actions">
          <button type="button" className="btn" onClick={() => fileInput.current?.click()}>
            SELECT FILES
          </button>
          <button type="button" className="btn primary" onClick={() => folderInput.current?.click()}>
            SELECT FOLDER
          </button>
        </div>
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

      <LoosePrompt onCreate={(name) => createBookForLoose(qc, name)} />

      <div className="shelf-head">
        <h2>LIBRARY</h2>
        <span className="faint">LATEST FIRST</span>
      </div>
      {isLoading ? null : books.length === 0 ? (
        <div className="empty-state glass">
          <b className="num">NO BOOKS YET</b>
          답사 폴더를 끌어다 놓으면 첫 번째 책이 만들어집니다.
        </div>
      ) : (
        <div className="books">
          {books.map((b, i) => (
            <BookCard key={b.id} book={b} index={i + 1} />
          ))}
        </div>
      )}
    </>
  );
}

/** 폴더 없이 놓은 사진: 책 이름을 물어본다 (촬영 날짜로 "2026.03 답사" 제안) */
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
      <b className="num" style={{ fontSize: 12, letterSpacing: '.14em' }}>NEW BOOK · {loose.files.length} PHOTOS</b>
      <input
        className="field"
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        onFocus={(e) => e.target.select()}
        onKeyDown={(e) => e.key === 'Escape' && setLoose(null)}
        aria-label="새 책 이름"
      />
      <button type="submit" className="btn primary" disabled={busy || !name.trim()}>
        {busy && <span className="spinner" />}CREATE ↵
      </button>
      <button type="button" className="btn ghost" onClick={() => setLoose(null)}>
        CANCEL
      </button>
      <span className="faint" style={{ fontSize: 11 }}>YYYY.MM_TITLE</span>
    </form>
  );
}

function BookCard({ book, index }: { book: BookSummary; index: number }) {
  const busy = book.pendingCount;
  const done = book.photoCount - book.pendingCount;
  return (
    <a className="book" href={bookHref(book.id)} data-book={book.title}>
      <div className="cover">
        {book.coverPhoto ? <img src={fileUrl(book.coverPhoto.thumbKey)} alt="" loading="lazy" /> : <div className="empty">NO PHOTOS</div>}
        <span className="spine" />
        <span className="cat tag-cat">{domainLabel(book.category)}</span>
        {busy > 0 && (
          <div className="progress" title={`분석 ${done}/${book.photoCount}`}>
            <i style={{ width: `${(done / Math.max(1, book.photoCount)) * 100}%` }} />
          </div>
        )}
      </div>
      <div className="body">
        <span className="idx">({String(index).padStart(2, '0')})</span>
        <div className="title">{book.title}</div>
        <div className="meta">
          <span>{book.visitYm ?? '----.--'}</span>
          <span>·</span>
          <span>{book.photoCount} PHOTOS</span>
          {busy > 0 && <span style={{ color: '#ffb3a8' }}>{busy} LEFT</span>}
          {book.failedCount > 0 && <span style={{ color: '#ffb3a8' }}>FAIL {book.failedCount}</span>}
        </div>
      </div>
    </a>
  );
}
