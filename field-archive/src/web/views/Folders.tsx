import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { type CSSProperties, useEffect, useMemo, useState } from 'react';
import { BibCard } from '../components/BibCard';
import { Dossier } from '../components/Dossier';
import { FilmStrip, frameName, HeroPhoto, PaperClip } from '../components/Film';
import { Marked, useMarkContext } from '../components/Marked';
import { api, type BookSummary, fileUrl, type Photo } from '../lib/api';
import { inClass, useCatalog } from '../lib/catalog-store';
import { fanOffset, folderTone, matchFolder, tabStep } from '../lib/folders';
import { ALL_TRACKS, useAllTracks, useBooks, useRecordNumbers } from '../lib/queries';
import { sortRecords } from '../lib/records';
import { go } from '../lib/router';
import { showError, useUi } from '../lib/store';
import { useTray } from '../lib/tray-store';
import { useUploads } from '../lib/uploads';
import { RecordStrip } from '../components/RecordStrip';

/** 손을 올리면 아래 서류철이 이만큼 내려가 속이 보인다 (px) */
const REVEAL = 150;
const callOf = (b: { callNumber: string | null }) => b.callNumber ?? '540.미분류';
const classOf = (b: { className: string | null }) => (b.className ? `540.${b.className}` : null);

/**
 * 13단계 2열 · 모음 / Archive Collection — 겹쳐 꽂힌 실물 서류철 더미 (참고 3).
 * 손(커서)을 올리면 아래 서류철들이 스프링처럼 내려가 그 서류철의 색인 탭·표지·초록이 드러난다.
 * 누르면 그 자리에서 열려 대표 도판 · YAMP 초록 · 밀착 필름 · 서지 카드가 나온다.
 */
export function FolderColumn({ openId }: { openId: string | null }) {
  const { data, isLoading } = useBooks();
  const { data: tracks } = useAllTracks();
  const cls = useCatalog((s) => s.filter);
  const q = useUi((s) => s.q);
  const [latestFirst, setLatestFirst] = useState(true);
  // 사진 속 글자·태그까지 찾으려면 서버 검색으로 서류철을 더한다
  const params = { ...ALL_TRACKS, q };
  const searchQ = useQuery({ queryKey: ['search', params], queryFn: () => api.search(params), enabled: !!q.trim(), placeholderData: keepPreviousData });
  const hitBooks = useMemo(() => new Set((q.trim() ? (searchQ.data?.items ?? []) : []).map((p) => p.bookId)), [q, searchQ.data]);
  const books = useMemo(
    () => sortRecords(data?.books ?? [], latestFirst).filter((b) => inClass(cls, b.className) && (!q.trim() || matchFolder(b, q) || hitBooks.has(b.id))),
    [data, latestFirst, cls, q, hitBooks],
  );
  const plates = useMemo(() => platesByBook(tracks?.items ?? []), [tracks]);
  const open = openId ? (data?.books.find((b) => b.id === openId) ?? null) : null;

  return (
    <section className="ws-col col-folders" aria-label="모음 / Archive Collection">
      <header className="col-head">
        <span className="col-no">02</span>
        <h2>
          모음 <small>/ Archive Collection</small>
        </h2>
        <span className="col-meta">
          {String(books.length).padStart(2, '0')} FILES{q.trim() ? ` · "${q.trim()}"` : ''}
        </span>
        {openId ? (
          <button type="button" className="col-tool" onClick={() => go({ name: 'library' })}>
            ← 더미로
          </button>
        ) : (
          <button type="button" className="col-tool" onClick={() => setLatestFirst((v) => !v)}>
            {latestFirst ? 'NEW → OLD' : 'OLD → NEW'}
          </button>
        )}
      </header>

      {openId ? (
        <>
          <TabRail books={books} openId={openId} />
          <div className="of-scroll">
            <OpenFolder key={openId} id={openId} summary={open} />
          </div>
        </>
      ) : (
        <FolderStack books={books} plates={plates} empty={!isLoading && books.length === 0} filtered={cls !== null || !!q.trim()} />
      )}
    </section>
  );
}

function platesByBook(items: readonly Photo[]) {
  const m = new Map<string, Photo[]>();
  for (const p of items) {
    const list = m.get(p.bookId);
    if (list) list.push(p);
    else m.set(p.bookId, [p]);
  }
  return m;
}

/** 열린 서류철 위: 다른 서류철로 바로 가는 계단식 탭 줄 */
function TabRail({ books, openId }: { books: BookSummary[]; openId: string }) {
  return (
    <nav className="tab-rail" aria-label="서류철 탭">
      {books.map((b) => (
        <a key={b.id} href={`#/books/${encodeURIComponent(b.id)}`} className={`rail-tab${b.id === openId ? ' on' : ''}`} style={{ '--fc': folderTone(b.className) } as CSSProperties} title={b.title}>
          {callOf(b)}
        </a>
      ))}
    </nav>
  );
}

function FolderStack({ books, plates, empty, filtered }: { books: BookSummary[]; plates: Map<string, Photo[]>; empty: boolean; filtered: boolean }) {
  const [hover, setHover] = useState<number | null>(null);
  return (
    <div className="folder-stack" onMouseLeave={() => setHover(null)}>
      {books.map((b, i) => (
        <FolderCard key={b.id} book={b} index={i} photos={plates.get(b.id) ?? []} offset={fanOffset(i, hover, REVEAL)} lifted={hover === i} onHover={() => setHover(i)} />
      ))}
      {empty && (
        <div className="mono-empty">
          {filtered ? '조건에 맞는 서류철이 없습니다.' : '아직 서류철이 없습니다 — 오른쪽 [추가] 에서 사진 · 녹음 · 메모를 넣어 주세요.'}
        </div>
      )}
    </div>
  );
}

function FolderCard({ book, index, photos, offset, lifted, onHover }: { book: BookSummary; index: number; photos: Photo[]; offset: number; lifted: boolean; onHover: () => void }) {
  const ctx = useMarkContext(book);
  const running = useCatalog((s) => !!s.running[book.id]) || book.dossierStatus === 'processing';
  const inTray = useTray((s) => s.entries.filter((e) => e.bookId === book.id).length);
  const coverKey = book.coverPhoto?.thumbKey ?? photos[0]?.thumbKey ?? null;
  const abs = book.dossier?.abstract.filter(Boolean) ?? [];
  const openIt = () => {
    const cover = book.coverPhotoId ?? book.coverPhoto?.id ?? photos[0]?.id;
    if (cover) useUi.getState().openPhoto(cover);
    go({ name: 'book', id: book.id });
  };
  const style = {
    '--fc': folderTone(book.className),
    '--tab-x': `${tabStep(index)}%`,
    transform: `translateY(${offset}px)`,
    zIndex: index + 1,
  } as CSSProperties;

  return (
    <article
      className={`folder${lifted ? ' lifted' : ''}${running ? ' running' : ''}`}
      style={style}
      role="button"
      tabIndex={0}
      aria-label={`${callOf(book)} ${book.title} 열기`}
      onMouseEnter={onHover}
      onFocus={onHover}
      onClick={openIt}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openIt();
        }
      }}
    >
      <div className="folder-tab">
        {classOf(book) && <span>{classOf(book)}</span>}
        <b>{callOf(book)}</b>
      </div>
      <i className="side-tab" aria-hidden="true" />
      <div className="folder-head">
        <span className="fh-title">{book.title}</span>
        <span className="fh-stamp">
          {book.visitYm ?? '----.--'} · PL.{String(book.photoCount).padStart(2, '0')}
          {running ? ' · ANALYZING' : book.dossierStatus === 'failed' ? ' · FAILED' : ''}
        </span>
      </div>
      <div className="folder-body">
        <span className="punch" aria-hidden="true" />
        <span className="punch" aria-hidden="true" />
        <figure className="folder-cover">
          <PaperClip />
          {coverKey ? <img src={fileUrl(coverKey)} alt="" loading="lazy" decoding="async" /> : <span className="hero-empty">도판 없음</span>}
        </figure>
        <div className="folder-abs">
          {abs.length ? (
            abs.slice(0, 3).map((l, i) => (
              <p key={i}>
                <Marked text={l} ctx={ctx} />
              </p>
            ))
          ) : (
            <p className="muted">3줄 초록 — 통합 분석 전</p>
          )}
        </div>
        <button
          type="button"
          className={`basket-btn${inTray ? ' on' : ''}`}
          disabled={!book.photoCount}
          onClick={(e) => {
            e.stopPropagation();
            void useTray.getState().addRecords([book.id]);
          }}
          title="이 서류철의 도판을 모두 출력 바구니에"
        >
          {inTray ? `✓ 출력 ${inTray}` : '+ 출력 담기'}
        </button>
      </div>
    </article>
  );
}

/**
 * 열린 서류철 — 대표 도판 + 클립 꼬리표 · YAMP 초록 · 밀착 필름(누르면 그 도판) · 서지 카드 · 도판 카드.
 * ← → 키로 도판을 옮긴다.
 */
function OpenFolder({ id, summary }: { id: string; summary: BookSummary | null }) {
  const qc = useQueryClient();
  const bookQ = useQuery({ queryKey: ['book', id], queryFn: () => api.book(id) });
  const numbers = useRecordNumbers();
  const openPhotoId = useUi((s) => s.openPhotoId);
  const allUploads = useUploads((s) => s.items);
  const uploads = useMemo(() => allUploads.filter((u) => u.bookId === id && (u.status === 'waiting' || u.status === 'uploading')), [allUploads, id]);
  const running = useCatalog((s) => !!s.running[id]);
  const photos = bookQ.data?.photos ?? [];
  const book = bookQ.data?.book ?? null;
  const ctx = useMarkContext(book);
  const coverId = book?.coverPhotoId ?? photos[0]?.id ?? null;
  const ids = photos.map((p) => p.id).join(',');
  useEffect(() => {
    const ui = useUi.getState();
    if (photos.length && (!ui.openPhotoId || !photos.some((p) => p.id === ui.openPhotoId))) ui.openPhoto(coverId ?? photos[0]!.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids, coverId]);
  const idx = photos.findIndex((p) => p.id === openPhotoId);
  const shown = idx >= 0 ? photos[idx]! : null;
  const shownInTray = useTray((s) => !!shown && s.entries.some((e) => e.id === shown.id));
  const inTray = useTray((s) => s.entries.filter((e) => e.bookId === id).length);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.key === 'Escape') return go({ name: 'library' });
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (!photos.length) return;
      e.preventDefault();
      const next = Math.min(photos.length - 1, Math.max(0, (idx < 0 ? 0 : idx) + (e.key === 'ArrowRight' ? 1 : -1)));
      useUi.getState().openPhoto(photos[next]!.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [photos, idx]);

  const setCover = async (photoId: string) => {
    try {
      await api.updateBook(id, { coverPhotoId: photoId });
      void qc.invalidateQueries({ queryKey: ['books'] });
      void qc.invalidateQueries({ queryKey: ['book', id] });
      useUi.getState().toast(`대표 사진을 ${frameName(photos.findIndex((p) => p.id === photoId))} 로 바꿨습니다`);
    } catch (err) {
      showError(err);
    }
  };

  if (bookQ.error)
    return (
      <div className="mono-empty">
        서류철을 찾을 수 없습니다 — <a href="#/">더미로</a>
      </div>
    );
  const b = book ?? summary;
  if (!b) return <div className="folder-open loading" />;
  const abs = b.dossier?.abstract.filter(Boolean) ?? [];

  return (
    <article className="folder folder-open" style={{ '--fc': folderTone(b.className), '--tab-x': '0%' } as CSSProperties} aria-label={`${callOf(b)} 열람`}>
      <div className="folder-tab">
        {classOf(b) && <span>{classOf(b)}</span>}
        <b>{callOf(b)}</b>
      </div>
      <i className="side-tab" aria-hidden="true" />
      <header className="of-head">
        <div className="of-stamps">
          <span>{callOf(b)}</span>
          <span>{b.visitYm ?? '----.--'}</span>
          <span>PL.{String(photos.length).padStart(2, '0')}</span>
          {numbers.get(id) && <span>NO.{numbers.get(id)}</span>}
        </div>
        <h3>{b.title}</h3>
        <div className="of-actions">
          <button type="button" className={`basket-btn${inTray ? ' on' : ''}`} disabled={!photos.length} onClick={() => void useTray.getState().addRecords([id])}>
            {inTray ? `✓ 출력 ${inTray}/${photos.length} · 나머지 담기` : '+ 출력 담기 (서류철 전체)'}
          </button>
          <button type="button" className="col-tool" onClick={() => go({ name: 'library' })} aria-label="서류철 닫기">
            × 닫기
          </button>
        </div>
      </header>

      <div className="of-sheet">
        <span className="punch" aria-hidden="true" />
        <span className="punch" aria-hidden="true" />
        <span className="punch" aria-hidden="true" />
        <HeroPhoto
          photo={shown}
          call={callOf(b)}
          sub={shown ? `${frameName(idx)} / ${photos.length}` : undefined}
          scanning={shown?.analysisStatus === 'processing' || running}
          caption={shown ? shown.plateCaption || shown.title || shown.filename : undefined}
        />
        {shown && (
          <button type="button" className={`basket-btn frame-basket${shownInTray ? ' on' : ''}`} onClick={() => useTray.getState().toggle(shown)}>
            {shownInTray ? `✓ ${frameName(idx)} 출력 담김` : `+ 출력 담기 · ${frameName(idx)}`}
          </button>
        )}
        <section className="of-abstract" aria-label="3줄 초록">
          <span className="of-kicker">ABSTRACT / 3줄 초록</span>
          {abs.length ? (
            <ol>
              {abs.slice(0, 3).map((l, i) => (
                <li key={i}>
                  <Marked text={l} ctx={ctx} />
                </li>
              ))}
            </ol>
          ) : (
            <p className="muted">통합 분석 전 — 아래 서지 카드의 [통합 분석]</p>
          )}
        </section>
        <FilmStrip photos={photos} activeId={shown?.id ?? null} coverId={coverId} onPick={(pid) => useUi.getState().openPhoto(pid)} onCover={(pid) => void setCover(pid)} uploads={uploads} />
      </div>

      {book && bookQ.data && (
        <>
          <div className="of-excerpt">
            <span className="excerpt-label">EXCERPT A / 서지</span>
            <BibCard book={book} />
          </div>
          <div className="of-plate">
            <Dossier photoId={shown?.id ?? null} index={idx + 1} recordNo={book.callNumber} hideVisual />
          </div>
          <div className="of-tools">
            <RecordStrip data={bookQ.data} no={numbers.get(id) ?? null} />
          </div>
        </>
      )}
    </article>
  );
}
