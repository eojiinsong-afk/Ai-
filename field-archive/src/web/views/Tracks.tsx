import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Dossier } from '../components/Dossier';
import { TrackCard, UploadCard } from '../components/PhotoCard';
import { PhotoPile } from '../components/PhotoPile';
import { PageHeading } from '../components/Shell';
import { api, type Book, type BookDetail, type Domain, type Photo } from '../lib/api';
import { dropOnBook, groupsFromPicked } from '../lib/drop-actions';
import { ALL_TRACKS, useAllTracks, useBooks, useRecordNumbers } from '../lib/queries';
import { filterTracks, groupTracksByRecord, kindLabel, pad, type TrackFilter, type TrackView } from '../lib/records';
import { readPref, safeStorage } from '../lib/crate';
import { go } from '../lib/router';
import { searchActive, showError, useUi } from '../lib/store';
import { useTray } from '../lib/tray-store';
import { useUploads } from '../lib/uploads';

const VIEW_KEY = 'far.tracks.view';

const FILTERS: Array<[TrackFilter, string]> = [
  ['all', 'ALL'],
  ['arch', 'ARCH'],
  ['exh', 'EXH'],
  ['analysis', 'ANALYZING'],
];

/** 02 TRACKS — 레코드 하나(#/books/id)의 사진, 또는 모든 사진·검색 결과(#/tracks) */
export function Tracks({ recordId }: { recordId: string | null }) {
  const q = useUi((s) => s.q);
  const tags = useUi((s) => s.tags);
  const domain = useUi((s) => s.domain);
  const scope = useUi((s) => s.scopeBookId);
  const openPhotoId = useUi((s) => s.openPhotoId);
  const searching = searchActive({ q, tags, domain });
  const [filter, setFilter] = useState<TrackFilter>('all');
  useEffect(() => setFilter('all'), [recordId]);
  // 레코드 화면: 사진 더미(PILE) / 격자(GRID). 방금 폴더를 놓은 레코드는 더미로 먼저 보여 준다
  const pileFor = useUi((s) => s.pileFor);
  const [layout, setLayout] = useState<'pile' | 'grid'>(() => (recordId && pileFor === recordId ? 'pile' : 'grid'));
  useEffect(() => setLayout(recordId && useUi.getState().pileFor === recordId ? 'pile' : 'grid'), [recordId]);
  useEffect(() => {
    if (recordId && pileFor === recordId) setLayout('pile');
  }, [pileFor, recordId]);
  // 전체 보기 / 폴더(레코드)별 보기 — 여러 레코드가 섞인 목록에서만
  const [view, setViewState] = useState<TrackView>(() => readPref(VIEW_KEY, ['all', 'folder'], 'all'));
  const setView = (v: TrackView) => {
    try {
      safeStorage()?.setItem(VIEW_KEY, v);
    } catch {
      /* 이번 화면에서만 */
    }
    setViewState(v);
  };

  const numbers = useRecordNumbers();
  const { data: booksData } = useBooks();
  const books = useMemo(() => new Map((booksData?.books ?? []).map((b) => [b.id, b])), [booksData]);

  const bookQ = useQuery({ queryKey: ['book', recordId], queryFn: () => api.book(recordId!), enabled: !!recordId });
  const params = { q, tags, domain, bookId: scope, limit: 1000 };
  const searchQ = useQuery({ queryKey: ['search', params], queryFn: () => api.search(params), enabled: searching, placeholderData: keepPreviousData });
  const allQ = useAllTracks(!searching && !recordId);

  const allUploads = useUploads((s) => s.items);
  const uploads = useMemo(() => allUploads.filter((u) => recordId && u.bookId === recordId), [allUploads, recordId]);
  const activeUploads = uploads.filter((u) => u.status === 'waiting' || u.status === 'uploading');

  const source: Photo[] = searching ? (searchQ.data?.items ?? []) : recordId ? (bookQ.data?.photos ?? []) : (allQ.data?.items ?? []);
  const recordDomainOf = (p: Photo): Domain | null => books.get(p.bookId)?.category ?? null;
  const list = filterTracks(source, filter, recordDomainOf);
  const paired = useMemo(() => new Set((bookQ.data?.pairs ?? []).map((p) => p.artworkId)), [bookQ.data]);

  // 고른 사진이 목록에 없으면 첫 사진을 고른다 (시안처럼 조사서는 늘 무언가를 보여 준다)
  const ids = list.map((p) => p.id).join(',');
  useEffect(() => {
    const ui = useUi.getState();
    if (list.length && (!ui.openPhotoId || !list.some((p) => p.id === ui.openPhotoId))) ui.openPhoto(list[0]!.id);
    if (!list.length && !activeUploads.length && ui.openPhotoId && !source.some((p) => p.id === ui.openPhotoId)) ui.openPhoto(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids]);

  const dossierRef = useRef<HTMLDivElement>(null);
  const select = (id: string) => {
    useUi.getState().openPhoto(id);
    if (window.matchMedia('(max-width: 900px)').matches) dossierRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  if (recordId && bookQ.error)
    return (
      <section className="screen">
        <div className="track-empty">
          RECORD NOT FOUND / <a href="#/">BACK TO CRATE ↗</a>
        </div>
      </section>
    );

  const record = bookQ.data?.book ?? null;
  const recordNo = recordId ? (numbers.get(recordId) ?? null) : null;
  const selectedIndex = list.findIndex((p) => p.id === openPhotoId);
  const selectedPhoto = source.find((p) => p.id === openPhotoId);
  const selectedRecordNo = selectedPhoto ? (numbers.get(selectedPhoto.bookId) ?? null) : recordNo;
  const byFolder = !recordId && view === 'folder';
  const loading = searching ? searchQ.isLoading : recordId ? bookQ.isLoading : allQ.isLoading;

  return (
    <section className="screen" aria-label="TRACKS">
      <PageHeading
        kicker="CONTACT SHEET / VISUAL INDEX"
        title="IMAGE"
        accent="TRACKS"
        right={
          <p className="heading-note">
            건축과 전시의 현장 기록을 프레임 단위로 분류합니다.
            <br />
            OBJECT DETECTION / METADATA / TAGGING
          </p>
        }
      />

      {recordId && bookQ.data && <RecordStrip data={bookQ.data} no={recordNo} />}
      {searching && <SearchStrip items={searchQ.data?.items ?? []} books={books} total={searchQ.data?.total ?? null} termTags={searchQ.data?.termTags ?? []} fetching={searchQ.isFetching} recordTitle={scope ? (books.get(scope)?.title ?? 'THIS RECORD') : null} />}

      <div className="tracks-layout">
        <div className="tracks-main">
          <div className="tracks-bar">
            <div className="bar-title">
              <strong>{searching ? 'SRCH' : (recordNo ?? 'ALL')}</strong>
              <span>{searching ? `“${q.trim() || tags.join(' + ') || 'FILTER'}”` : record ? (record.visitYm ? `${record.visitYm}_${record.title}` : record.title) : 'ALL FIELD RECORDS'}</span>
              <span className="muted">{pad(list.length, 2)} TRACKS</span>
            </div>
            <div className="filter-tabs" role="group" aria-label="Filter tracks">
              {FILTERS.map(([f, label]) => (
                <button key={f} className={`filter-tab${filter === f ? ' active' : ''}`} type="button" onClick={() => setFilter(f)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          {recordId && (
            <div className="view-toggle" role="radiogroup" aria-label="Layout">
              <span className="view-toggle-label">LAYOUT</span>
              {(
                [
                  ['pile', 'PILE'],
                  ['grid', 'GRID'],
                ] as const
              ).map(([v, label]) => (
                <button key={v} type="button" role="radio" aria-checked={layout === v} className={`filter-tab${layout === v ? ' active' : ''}`} onClick={() => setLayout(v)}>
                  {label}
                </button>
              ))}
            </div>
          )}
          {!recordId && (
            <div className="view-toggle" role="radiogroup" aria-label="View">
              <span className="view-toggle-label">VIEW</span>
              {(
                [
                  ['all', 'ALL VIEW'],
                  ['folder', 'BY FOLDER'],
                ] as const
              ).map(([v, label]) => (
                <button key={v} type="button" role="radio" aria-checked={view === v} className={`filter-tab${view === v ? ' active' : ''}`} onClick={() => setView(v)}>
                  {label}
                </button>
              ))}
            </div>
          )}
          {recordId && layout === 'pile' && (list.length > 0 || activeUploads.length > 0) ? (
            <PhotoPile photos={list} uploads={filter === 'all' ? activeUploads : []} recordDomain={record?.category ?? null} paired={paired} onSelect={select} />
          ) : byFolder && list.length > 0 ? (
            <div className="photo-folders" aria-label="Tracks by folder">
              {groupTracksByRecord(list, (id) => numbers.get(id) ?? '~').map((g) => {
                const b = books.get(g.bookId);
                return (
                  <section key={g.bookId} className="folder-group" aria-label={b?.title ?? 'RECORD'}>
                    <header className="folder-head">
                      <span className="folder-no">{numbers.get(g.bookId) ?? '···'}</span>
                      <a className="folder-title" href={`#/books/${g.bookId}`}>
                        {b ? (b.visitYm ? `${b.visitYm}_${b.title}` : b.title) : 'RECORD'}
                      </a>
                      <span className="folder-meta">
                        {kindLabel(b?.category)} · {pad(g.items.length, 2)} TRACKS
                      </span>
                      <i className="folder-rule" />
                    </header>
                    <div className="photo-grid">
                      {g.items.map(({ track: p, index }) => (
                        <TrackCard key={p.id} photo={p} index={index} recordDomain={recordDomainOf(p)} paired={paired.has(p.id)} onSelect={select} />
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
          ) : (
            <div className="photo-grid" aria-label="Photographic tracks">
              {list.map((p, i) => (
                <TrackCard
                  key={p.id}
                  photo={p}
                  index={i + 1}
                  recordDomain={recordDomainOf(p)}
                  recordLabel={recordId ? undefined : (numbers.get(p.bookId) ?? undefined)}
                  paired={paired.has(p.id)}
                  onSelect={select}
                />
              ))}
              {filter === 'all' && activeUploads.map((u) => <UploadCard key={u.id} item={u} />)}
              {!loading && list.length === 0 && activeUploads.length === 0 && (
                <div className="track-empty">
                  {source.length > 0
                    ? 'NO TRACKS MATCH THIS FILTER / RESET FILTER TO CONTINUE'
                    : searching
                      ? 'NO MATCH / 다른 말로 찾거나 태그 조건을 빼 보세요'
                      : recordId
                        ? 'EMPTY RECORD / 사진이나 폴더를 끌어다 놓으면 이 레코드에 바로 들어갑니다'
                        : 'NO TRACKS YET / CRATE 에 답사 폴더를 끌어다 놓으세요'}
                </div>
              )}
            </div>
          )}
        </div>
        <div ref={dossierRef} className="dossier-slot">
          <Dossier photoId={openPhotoId} index={selectedIndex >= 0 ? selectedIndex + 1 : 0} recordNo={selectedRecordNo} />
        </div>
      </div>
    </section>
  );
}

/** 레코드 머리줄: 제목·연월 고치기, 분야(바꾸면 다시 분석 확인), 사진 더하기, 다시 분석, 지우기, 진행 막대, 올리기 현황 */
function RecordStrip({ data, no }: { data: BookDetail; no: string | null }) {
  const qc = useQueryClient();
  const { book, photos } = data;
  const id = book.id;
  const fileInput = useRef<HTMLInputElement>(null);
  const allUploads = useUploads((s) => s.items);
  const clearFinished = useUploads((s) => s.clearFinished);
  const uploads = allUploads.filter((u) => u.bookId === id);
  const active = uploads.filter((u) => u.status === 'waiting' || u.status === 'uploading');
  const dup = uploads.filter((u) => u.status === 'duplicate');
  const skipped = uploads.filter((u) => u.status === 'skipped');
  const failedUp = uploads.filter((u) => u.status === 'error');

  // 실시간 소식으로 사진 상태가 바뀌므로 개수는 사진 목록에서 바로 센다
  const counts = { pending: 0, processing: 0, done: 0, failed: 0 };
  for (const p of photos) counts[p.analysisStatus]++;
  const total = photos.length;
  const finished = counts.done + counts.failed;

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['book', id] });
    void qc.invalidateQueries({ queryKey: ['books'] });
  };

  const reanalyzeAll = async (reason: 'category' | 'button') => {
    const ui = useUi.getState();
    const go1 = await ui.ask({
      title: reason === 'category' ? '이 레코드 사진을 새 분야 기준으로 다시 분석할까요?' : '이 레코드 사진을 모두 다시 분석할까요?',
      body:
        reason === 'category'
          ? `분야를 '${book.category === '건축' ? '전시' : '건축'}'(으)로 바꿨습니다. 다시 분석하면 그 분야에 맞는 방식으로 제목과 태그를 새로 붙입니다.`
          : 'AI 가 제목·태그·설명을 처음부터 다시 붙입니다.',
      actions: [
        { label: '그대로 두기', value: 'no', kind: 'ghost' },
        { label: '다시 분석', value: 'yes', kind: 'primary' },
      ],
    });
    if (go1 !== 'yes') return;
    let includeEdited = false;
    if (data.editedCount > 0) {
      const ans = await ui.ask({
        title: `손으로 고친 사진 ${data.editedCount}장도 다시 분석할까요?`,
        body: '고친 사진까지 다시 분석하면 직접 고친 제목·태그가 AI 결과로 바뀝니다.',
        actions: [
          { label: '고친 사진도 포함', value: 'all', kind: 'danger' },
          { label: '고친 사진은 빼고', value: 'skip', kind: 'primary' },
        ],
      });
      if (ans === null) return;
      includeEdited = ans === 'all';
    }
    try {
      const r = await api.reanalyzeBook(id, { includeEdited });
      ui.toast(`사진 ${r.queued}장을 다시 분석합니다${r.skippedEdited ? ` (고친 사진 ${r.skippedEdited}장은 그대로)` : ''}`);
      refresh();
    } catch (err) {
      showError(err);
    }
  };

  const changeCategory = async (category: Domain) => {
    if (category === book.category) return;
    try {
      await api.updateBook(id, { category });
      refresh();
      if (total > 0) await reanalyzeAll('category');
    } catch (err) {
      showError(err);
    }
  };

  const removeBook = async () => {
    const ans = await useUi.getState().ask({
      title: `'${book.title}' 레코드를 지울까요?`,
      body: `레코드 안의 사진 ${total}장도 함께 지워집니다. 원래 사진 파일(맥의 폴더)은 그대로 남습니다.`,
      actions: [
        { label: '취소', value: 'no', kind: 'ghost' },
        { label: '레코드 지우기', value: 'yes', kind: 'danger' },
      ],
    });
    if (ans !== 'yes') return;
    try {
      await api.deleteBook(id);
      useUi.getState().toast(`'${book.title}' 레코드를 지웠습니다`);
      void qc.invalidateQueries({ queryKey: ['books'] });
      void qc.invalidateQueries({ queryKey: ['search', ALL_TRACKS] });
      go({ name: 'library' });
    } catch (err) {
      showError(err);
    }
  };

  return (
    <div className="record-strip">
      <div className="record-row">
        <div className="record-id">
          <a className="record-back" href="#/" title="CRATE 로">
            ← CRATE
          </a>
          <span className="ledger-no">{no ?? '···'}</span>
          <EditableTitle book={book} onSaved={refresh} />
        </div>
        <div className="record-tools">
          <div className="filter-tabs" role="radiogroup" aria-label="분야">
            {(['건축', '전시'] as const).map((c) => (
              <button key={c} type="button" className={`filter-tab${book.category === c ? ' active' : ''}`} role="radio" aria-checked={book.category === c} onClick={() => void changeCategory(c)}>
                {c === '건축' ? 'ARCH' : 'EXH'}
              </button>
            ))}
          </div>
          {counts.failed > 0 && (
            <button
              type="button"
              className="action-btn signal-btn"
              onClick={async () => {
                try {
                  const r = await api.reanalyzeBook(id, { onlyFailed: true });
                  useUi.getState().toast(`실패한 사진 ${r.queued}장을 다시 분석합니다`);
                  refresh();
                } catch (err) {
                  showError(err);
                }
              }}
            >
              RETRY {pad(counts.failed, 2)} FAILED
            </button>
          )}
          <button type="button" className="action-btn tray-btn" onClick={() => void useTray.getState().addRecords([id])} disabled={total === 0}>
            + 레코드 전체 담기
          </button>
          <button type="button" className="action-btn primary" onClick={() => fileInput.current?.click()}>
            <span className="mini-cross" />
            ADD TRACKS
          </button>
          <button type="button" className="action-btn" onClick={() => void reanalyzeAll('button')} disabled={total === 0}>
            ↻ RE-ANALYZE ALL
          </button>
          <button type="button" className="action-btn danger" onClick={() => void removeBook()}>
            × DELETE
          </button>
          <input
            ref={fileInput}
            type="file"
            hidden
            multiple
            accept="image/*,.heic,.heif,.dng"
            onChange={(e) => {
              if (e.target.files?.length) dropOnBook(id, groupsFromPicked(e.target.files));
              e.target.value = '';
            }}
          />
        </div>
      </div>
      <div className="record-readout">
        <span>
          <b>{pad(total, 2)}</b> TRACKS
        </span>
        <span>
          <b className="signal">{pad(counts.pending + counts.processing, 2)}</b> LEFT
        </span>
        {data.pairs.length > 0 && (
          <span>
            <b>{pad(data.pairs.length, 2)}</b> CAPTION PAIRS
          </span>
        )}
        {data.editedCount > 0 && (
          <span>
            <b>{pad(data.editedCount, 2)}</b> EDITED
          </span>
        )}
        <div className="progress record-progress" title={`분석 ${finished}/${total}`}>
          <i style={{ width: `${total ? (finished / total) * 100 : 0}%` }} />
        </div>
        <span>
          {finished}/{total}
        </span>
      </div>
      {(active.length > 0 || dup.length + skipped.length + failedUp.length > 0) && (
        <div className="upload-note">
          {active.length > 0 && (
            <span>
              <span className="spinner" /> UPLOADING {pad(active.length, 2)}
            </span>
          )}
          {dup.length > 0 && <span title={dup.map((d) => `${d.name}: ${d.message}`).join('\n')}>{dup.length} DUPLICATES SKIPPED</span>}
          {skipped.length > 0 && <span title={skipped.map((d) => `${d.name}: ${d.message}`).join('\n')}>{skipped.length} NON-PHOTOS SKIPPED</span>}
          {failedUp.length > 0 && (
            <span className="signal" title={failedUp.map((d) => `${d.name}: ${d.message}`).join('\n')}>
              {failedUp.length} FAILED — {failedUp[0]!.message}
            </span>
          )}
          {active.length === 0 && (
            <button type="button" className="sort-btn" onClick={() => clearFinished(id)}>
              CLOSE ×
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** 레코드 제목·연월 바로 고치기 (누르면 입력칸, Enter 저장, Esc 취소) */
function EditableTitle({ book, onSaved }: { book: Book; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(book.title);
  const [ym, setYm] = useState(book.visitYm ?? '');
  const save = async () => {
    try {
      await api.updateBook(book.id, { title, visitYm: ym.trim() || null });
      setEditing(false);
      onSaved();
    } catch (err) {
      showError(err);
    }
  };
  if (!editing)
    return (
      <h2
        className="record-title"
        onClick={() => {
          setTitle(book.title);
          setYm(book.visitYm ?? '');
          setEditing(true);
        }}
        title="눌러서 고치기"
      >
        {book.title}
        <span className="ym">{book.visitYm ?? '----.--'}</span>
      </h2>
    );
  return (
    <form
      className="record-edit"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      onKeyDown={(e) => e.key === 'Escape' && setEditing(false)}
    >
      <input className="add-tag-input title" value={title} autoFocus onChange={(e) => setTitle(e.target.value)} aria-label="레코드 이름" />
      <input className="add-tag-input ym" value={ym} placeholder="2026.03" onChange={(e) => setYm(e.target.value)} aria-label="방문 연월" />
      <button type="submit" className="action-btn signal-btn">
        SAVE
      </button>
      <button type="button" className="action-btn" onClick={() => setEditing(false)}>
        CANCEL
      </button>
    </form>
  );
}

/** 검색 줄: 검색어 → 태그로 알아들은 말, 태그 겹쳐 찾기, 레코드 안에서만 찾기 */
function SearchStrip({ items, books, total, termTags, fetching, recordTitle }: { items: Photo[]; books: Map<string, { photoCount: number }>; total: number | null; termTags: Array<{ term: string; tag: string | null }>; fetching: boolean; recordTitle: string | null }) {
  const q = useUi((s) => s.q);
  const tags = useUi((s) => s.tags);
  const domain = useUi((s) => s.domain);
  const scope = useUi((s) => s.scopeBookId);
  const toggleTag = useUi((s) => s.toggleTag);
  const setScope = useUi((s) => s.setScope);
  const { data: tagData } = useQuery({
    queryKey: ['tags', domain, scope],
    queryFn: () => api.tags({ domain, bookId: scope }),
  });
  const topTags = (tagData?.tags ?? []).filter((t) => t.kind === 'standard' && !tags.includes(t.tag)).slice(0, 24);
  const understood = termTags.filter((t) => t.tag && !tags.includes(t.tag));
  return (
    <div className="search-strip">
      <div className="search-line">
        <span className="eyebrow section-kicker">SEARCH RESULTS</span>
        {q.trim() && <strong>‘{q.trim()}’</strong>}
        <span className="muted">{total === null ? '···' : `${pad(total, 2)} TRACKS`}</span>
        {fetching && <span className="spinner" />}
        {understood.map((t) => (
          <span key={t.term} className="muted">
            ‘{t.term}’ → <b className="signal">{t.tag}</b>
          </span>
        ))}
        {scope && (
          <button type="button" className="filter-tab active" onClick={() => setScope(null)} title="모든 레코드에서 찾기">
            IN: {recordTitle} ×
          </button>
        )}
      </div>
      {items.length > 0 && <SearchTrayActions items={items} books={books} words={[...splitWords(q), ...tags]} />}
      <div className="tag-filter">
        <span className="meta-key">TAGS</span>
        <div className="tag-list">
          {tags.map((t) => (
            <button key={t} type="button" className="tag-chip on" onClick={() => toggleTag(t)} title="빼기">
              {t} ×
            </button>
          ))}
          {topTags.map((t) => (
            <button key={t.tag} type="button" className="filter-tab" onClick={() => toggleTag(t.tag)}>
              {t.tag} <span className="muted">{t.count}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

const splitWords = (q: string) =>
  q
    .split(/[\s,]+/u)
    .map((w) => w.replace(/^["'#]+|["']+$/gu, '').trim())
    .filter(Boolean);

/** 검색 결과 → 공유 트레이: 결과 사진만 / 그 사진들이 속한 레코드 전체 */
function SearchTrayActions({ items, books, words }: { items: Photo[]; books: Map<string, { photoCount: number }>; words: string[] }) {
  const recordIds = [...new Set(items.map((p) => p.bookId))];
  const recordPhotos = recordIds.reduce((n, id) => n + (books.get(id)?.photoCount ?? 0), 0);
  const tray = useTray.getState();
  return (
    <div className="search-tray">
      <span className="meta-key">SHARE</span>
      <button type="button" className="action-btn tray-btn" onClick={() => tray.addPhotos(items, words)}>
        + 결과 {items.length}장 담기
      </button>
      <button type="button" className="action-btn tray-btn" onClick={() => void tray.addRecords(recordIds, words)}>
        + 해당 레코드 전체 담기 ({recordIds.length}개 프로젝트 · {recordPhotos}장)
      </button>
    </div>
  );
}
