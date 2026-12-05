import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { IconFolder } from '../components/Icons';
import { api, type BookSummary, fileUrl } from '../lib/api';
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
            <span>권</span>
          </div>
          <div>
            <b>{totalPhotos.toLocaleString()}</b>
            <span>장의 사진</span>
          </div>
        </div>
      </section>

      <div className="dropzone">
        <div className="drop-icon">
          <IconFolder size={26} />
        </div>
        <div>
          <h3>답사 폴더를 이 창에 끌어다 놓으세요</h3>
          <p>폴더 하나가 책 한 권이 됩니다. 이름에 날짜가 있으면(예: 202603_경복궁) 방문 연월로, ‘전시’가 들어 있으면 전시 책으로 정리합니다.</p>
        </div>
        <div className="actions">
          <button type="button" className="btn" onClick={() => fileInput.current?.click()}>
            사진 고르기
          </button>
          <button type="button" className="btn primary" onClick={() => folderInput.current?.click()}>
            폴더 고르기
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
        <h2>서재</h2>
        <span className="faint">최근 답사 순</span>
      </div>
      {isLoading ? null : books.length === 0 ? (
        <div className="empty-state glass">
          <b>아직 책이 없습니다</b>
          답사 사진 폴더를 끌어다 놓으면 첫 번째 책이 만들어집니다.
        </div>
      ) : (
        <div className="books">
          {books.map((b) => (
            <BookCard key={b.id} book={b} />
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
      <b>사진 {loose.files.length}장을 넣을 새 책 이름</b>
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
        {busy && <span className="spinner" />}책 만들기 ↵
      </button>
      <button type="button" className="btn ghost" onClick={() => setLoose(null)}>
        취소
      </button>
      <span className="faint" style={{ fontSize: 12 }}>
        예: 2026.03 경복궁 · 2026.04 김수근 전시
      </span>
    </form>
  );
}

function BookCard({ book }: { book: BookSummary }) {
  const busy = book.pendingCount;
  const done = book.photoCount - book.pendingCount;
  return (
    <a className="book" href={bookHref(book.id)} data-book={book.title}>
      <div className="cover">
        {book.coverPhoto ? <img src={fileUrl(book.coverPhoto.thumbKey)} alt="" loading="lazy" /> : <div className="empty">사진 없음</div>}
        <span className="spine" />
        <span className="cat tag-cat">{book.category}</span>
        {busy > 0 && (
          <div className="progress" title={`분석 ${done}/${book.photoCount}`}>
            <i style={{ width: `${(done / Math.max(1, book.photoCount)) * 100}%` }} />
          </div>
        )}
      </div>
      <div className="body">
        <div className="title">{book.title}</div>
        <div className="meta">
          <span>{book.visitYm ?? '연월 없음'}</span>
          <span>·</span>
          <span>사진 {book.photoCount}장</span>
          {busy > 0 && <span style={{ color: '#ffb3a8' }}>분석 {busy}장 남음</span>}
          {book.failedCount > 0 && <span style={{ color: '#ffb3a8' }}>실패 {book.failedCount}</span>}
        </div>
      </div>
    </a>
  );
}
