import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { FilmStrip, frameName, HeroPhoto } from '../components/Film';
import { api, type BookSummary, type Photo } from '../lib/api';
import { inClass, useCatalog } from '../lib/catalog-store';
import { useAllTracks, useBooks } from '../lib/queries';
import { sortRecords } from '../lib/records';
import { go } from '../lib/router';
import { showError, useUi } from '../lib/store';
import { platesOf } from '../lib/plates';


/**
 * 확인 · 서고 — 문헌철마다 대표 사진 한 장 (격자 없음) + 클립 꼬리표(손글씨 청구기호) + 아래 #141414 밀착 필름 띠.
 * 필름 칸을 누르면 그 도판을 크게 보고, [대표 사진으로 지정] 하면 표지가 바뀐다. 큰 사진을 누르면 열람(리더)으로.
 */
export function ArchiveView() {
  const { data, isLoading } = useBooks();
  const { data: tracks } = useAllTracks();
  const cls = useCatalog((s) => s.filter);
  const [latestFirst, setLatestFirst] = useState(true);
  const books = useMemo(() => sortRecords(data?.books ?? [], latestFirst).filter((b) => inClass(cls, b.className)), [data, latestFirst, cls]);
  const plates = useMemo(() => platesOf(tracks?.items ?? []), [tracks]);
  const photoCount = books.reduce((n, b) => n + b.photoCount, 0);

  return (
    <section className="screen archive-screen" aria-label="서고">
      <div className="mono-toolbar">
        <span>
          문헌철 {books.length} · 도판 {photoCount}
        </span>
        <button type="button" className="text-btn" onClick={() => setLatestFirst((v) => !v)}>
          {latestFirst ? '최근 순' : '오래된 순'}
        </button>
      </div>
      <div className="archive-list">
        {books.map((b) => (
          <ArchiveItem key={b.id} book={b} photos={plates.get(b.id) ?? []} />
        ))}
        {!isLoading && books.length === 0 && (
          <div className="mono-empty">
            {cls !== null ? '이 분류에 든 문헌철이 없습니다.' : '아직 문헌철이 없습니다 — 빨간 원 [접수] 에서 사진·녹음·메모를 넣어 주세요.'}
            <button type="button" className="text-btn solid" onClick={() => go({ name: 'intake' })}>
              접수로
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

function ArchiveItem({ book, photos }: { book: BookSummary; photos: Photo[] }) {
  const qc = useQueryClient();
  const coverId = book.coverPhotoId ?? book.coverPhoto?.id ?? photos[0]?.id ?? null;
  const [pick, setPick] = useState<string | null>(null);
  const running = useCatalog((s) => !!s.running[book.id]) || book.dossierStatus === 'processing';
  const shownId = pick && photos.some((p) => p.id === pick) ? pick : coverId;
  const shown = photos.find((p) => p.id === shownId) ?? photos[0] ?? null;
  const idx = shown ? photos.indexOf(shown) : -1;
  const d = book.dossier;

  const setCover = async (id: string) => {
    try {
      await api.updateBook(book.id, { coverPhotoId: id });
      void qc.invalidateQueries({ queryKey: ['books'] });
      void qc.invalidateQueries({ queryKey: ['book', book.id] });
      useUi.getState().toast(`${book.callNumber ?? book.title} — 대표 사진을 ${frameName(photos.findIndex((p) => p.id === id))} 로 바꿨습니다`);
    } catch (err) {
      showError(err);
    }
  };
  const open = () => {
    if (shown) useUi.getState().openPhoto(shown.id);
    go({ name: 'book', id: book.id });
  };

  return (
    <article className="archive-item">
      <div className="archive-visual">
        <HeroPhoto
          photo={shown}
          call={book.callNumber ?? '540.미분류'}
          onClick={open}
          scanning={running}
          caption={shown ? `${frameName(idx)} · ${shown.plateCaption || shown.title || shown.filename}` : undefined}
        />
        <FilmStrip photos={photos} activeId={shown?.id ?? null} coverId={coverId} onPick={setPick} onCover={(id) => void setCover(id)} label={`${book.title} 밀착 필름`} />
      </div>
      <div className="archive-text">
        <div className="call">{book.callNumber ?? '540.미분류'}</div>
        <h2>
          <a href={`#/books/${encodeURIComponent(book.id)}`}>{book.title}</a>
        </h2>
        <div className="meta">
          {[book.className ? `분류 540.${book.className}` : '분류 전', book.visitYm, `도판 ${book.photoCount}`, book.pendingCount ? `분석 대기 ${book.pendingCount}` : null, book.failedCount ? `실패 ${book.failedCount}` : null]
            .filter(Boolean)
            .join(' · ')}
        </div>
        {running ? (
          <p className="status">통합 분석 중…</p>
        ) : book.dossierStatus === 'failed' ? (
          <p className="status bad">분석 실패 — {book.dossierError}</p>
        ) : null}
        {d?.abstract.length ? (
          <ol className="abstract">
            {d.abstract.slice(0, 3).map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ol>
        ) : (
          <p className="muted">3줄 초록 — 통합 분석 전</p>
        )}
        {d?.details.length ? (
          <div className="keywords">
            {d.details.slice(0, 12).map((t) => (
              <span key={t}>#{t}</span>
            ))}
          </div>
        ) : null}
        <button type="button" className="text-btn solid" onClick={open}>
          열람 →
        </button>
      </div>
    </article>
  );
}
