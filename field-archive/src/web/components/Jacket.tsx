import { type BookSummary, fileUrl } from '../lib/api';
import { latDms } from '../lib/geo';
import { kindLabel, pad } from '../lib/records';

/** 표지 아래 한 줄 상태: 분석 중 / 실패 / 분야 */
export function recordSub(book: BookSummary): string {
  if (book.pendingCount > 0) return `ANALYZING / ${book.pendingCount} LEFT`;
  if (book.failedCount > 0) return `FAIL ${book.failedCount} / RETRY IN TRACKS`;
  return `${book.category === '전시' ? 'EXHIBITION' : 'ARCHITECTURE'} / FIELD RECORD`;
}

/** LP 재킷 (시안의 jacket-stage): 뒤에 검은 판(다홍 라벨) + 앞에 표지 */
export function Jacket({ book, no, lat, lock = true }: { book: BookSummary; no: string; lat: number | null; lock?: boolean }) {
  const busy = book.pendingCount;
  const done = book.photoCount - busy;
  return (
    <div className="jacket-stage" {...(lock ? { 'data-lock': '', 'data-lock-label': `LOCK / REC-${no} / ${book.title}` } : {})}>
      <div className="vinyl-disc" aria-hidden="true">
        <span className="vinyl-label">FAR / {no}</span>
      </div>
      <div className="jacket-cover">
        {book.coverPhoto ? <img src={fileUrl(book.coverPhoto.thumbKey)} alt={`${book.title} archive cover`} loading="lazy" draggable={false} /> : <div className="cover-blank">NO TRACKS</div>}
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
            <span>{recordSub(book)}</span>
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
  );
}
