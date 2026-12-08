/**
 * 마이크로피시 시트 — 위 22% 밝은 서지 띠(청구기호·문헌명 / 도판 수·1/1) + 아래 78% 필름 바탕 도판 격자.
 * 기울기·겹침 없이 반듯한 정사영 격자. 01 서고함 카드와 02 기록목록 밀착 시트가 같이 쓴다.
 */
import type { CSSProperties } from 'react';
import { type BookSummary, fileUrl, type Photo } from '../lib/api';
import { pad } from '../lib/records';
import type { UploadItem } from '../lib/uploads';

const ROWS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
/** 밀착 시트의 칸 이름: 5칸씩 A1…A5, B1… */
export const frameLabel = (i: number, cols = 5) => `${ROWS[Math.floor(i / cols) % ROWS.length]}${(i % cols) + 1}`;

const thumbClass = (p: Photo) => `fiche-frame${p.analysisStatus === 'processing' ? ' scanning' : p.analysisStatus === 'pending' ? ' waiting' : p.analysisStatus === 'failed' ? ' failed' : ''}`;

function FicheHead({ book, count, sub }: { book: BookSummary | undefined; count: number; sub?: string }) {
  return (
    <header className="fiche-head">
      <span className="fiche-id">
        <b>{book?.callNumber ?? '540.미분류'}</b>
        <strong>{book?.title ?? '문헌철'}</strong>
      </span>
      <span className="fiche-count">
        <b>도판 {pad(count, 2)}</b>
        <small>{sub ?? '1 / 1'}</small>
      </span>
    </header>
  );
}

/** 01 서고함: 3:2 시트 한 장 (도판 최대 4×2) */
export function FicheCard({ book, photos, focus, pickedId, onSelect }: { book: BookSummary; photos: Photo[]; focus: boolean; pickedId: string | null; onSelect: (bookId: string, photoId: string | null) => void }) {
  const cover = book.coverPhoto?.id;
  const ordered = cover ? [...photos.filter((p) => p.id === cover), ...photos.filter((p) => p.id !== cover)] : photos;
  const shown = ordered.slice(0, 8);
  const scanning = photos.some((p) => p.analysisStatus === 'processing');
  return (
    <article className={`fiche-card${focus ? ' focus' : ''}${scanning ? ' scanning' : ''}`} aria-label={`${book.callNumber ?? ''} ${book.title}`}>
      <button type="button" className="fiche-hit" onClick={() => onSelect(book.id, null)} aria-label={`${book.title} 서지 카드 보기`} data-lock="" data-lock-label={`${book.callNumber ?? '540.미분류'} / ${book.title}`} />
      <FicheHead book={book} count={book.photoCount} />
      {/* 늘 4×2 = 8칸 광학 격자: 찍힌 칸은 도판, 빈 칸은 감광되지 않은 필름 자리 (A1–B4) */}
      <div className="fiche-film">
        {Array.from({ length: 8 }, (_, i) => {
          const p = shown[i];
          const no = frameLabel(i, 4);
          return p ? (
            <button key={p.id} type="button" className={`${thumbClass(p)}${pickedId === p.id ? ' picked' : ''}`} onClick={() => onSelect(book.id, p.id)} aria-label={`${no} ${p.plateCaption || p.title || p.filename}`}>
              <img src={fileUrl(p.thumbKey)} alt="" loading="lazy" decoding="async" draggable={false} />
              <span className="frame-no">{no}</span>
            </button>
          ) : (
            <span key={`empty-${i}`} className="fiche-frame empty" aria-hidden="true">
              <span className="frame-no">{no}</span>
            </span>
          );
        })}
        {book.photoCount > shown.length && shown.length > 0 && <span className="fiche-more">+{book.photoCount - shown.length}</span>}
      </div>
    </article>
  );
}

/** 02 기록목록: 문헌철 하나의 밀착 시트 (A1, A2 … 칸 이름) */
export function ContactSheet({
  book,
  photos,
  uploads = [],
  selectedId,
  onSelect,
  sheetNo,
  sheets,
}: {
  book: BookSummary | undefined;
  photos: Photo[];
  uploads?: UploadItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  sheetNo?: number;
  sheets?: number;
}) {
  return (
    <section className="contact-sheet" aria-label={book?.title ?? '밀착 시트'}>
      <FicheHead book={book} count={photos.length} sub={sheets && sheets > 1 ? `${sheetNo} / ${sheets}` : '1 / 1'} />
      <div className="contact-film" style={{ '--cols': 5 } as CSSProperties}>
        {photos.map((p, i) => (
          <button key={p.id} type="button" className={`${thumbClass(p)}${selectedId === p.id ? ' picked' : ''}`} onClick={() => onSelect(p.id)} aria-label={`${frameLabel(i)} ${p.plateCaption || p.title || p.filename}`} aria-pressed={selectedId === p.id}>
            <img src={fileUrl(p.thumbKey)} alt="" loading="lazy" decoding="async" draggable={false} />
            <span className="frame-no">{frameLabel(i)}</span>
          </button>
        ))}
        {uploads.map((u, i) => (
          <span key={u.id} className="fiche-frame uploading" title={u.name}>
            {u.previewUrl ? <img src={u.previewUrl} alt="" /> : <i>{u.name}</i>}
            <span className="frame-no">{frameLabel(photos.length + i)}</span>
          </span>
        ))}
      </div>
    </section>
  );
}
