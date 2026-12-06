import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ProjectPanel } from '../components/ProjectPanel';
import { type BookSummary, fileUrl, type Photo } from '../lib/api';
import { createBookForLoose, dropOnLibrary, groupsFromPicked } from '../lib/drop-actions';
import { useLayoutMode } from '../lib/layout-mode';
import { type DomainFilter, filterProjects, readPref, savePref } from '../lib/prefs';
import { useAllTracks, useBooks, useRecordNumbers } from '../lib/queries';
import { kindLabel, pad, sortRecords } from '../lib/records';
import { showError, useUi } from '../lib/store';
import { tableLayout } from '../lib/table-layout';
import { useTableSelection } from '../lib/table-store';
import { ScanMonitor } from '../components/ScanMonitor';

const DOMAINS: ReadonlyArray<[DomainFilter, string]> = [
  ['all', 'ALL'],
  ['arch', 'ARCH'],
  ['exh', 'EXH'],
];
const DOMAIN_KEY = 'far.table.domain';

/**
 * 01 TABLE — 올린 사진 더미들이 섞여 놓인 작업 테이블.
 * PILE 모드: 프로젝트(폴더)마다 비뚤게 쌓인 더미, 이웃 더미와 섞인다. GRID 모드: 프로젝트 카드 격자.
 * 사진(또는 카드)을 누르면 오른쪽 패널에 그 프로젝트 정보와 관련 사진이 뜬다.
 */
export function TableView() {
  const qc = useQueryClient();
  const mode = useLayoutMode((s) => s.mode);
  const { data, isLoading } = useBooks();
  const { data: tracks } = useAllTracks();
  const numbers = useRecordNumbers();
  const [domain, setDomainState] = useState<DomainFilter>(() => readPref(DOMAIN_KEY, ['all', 'arch', 'exh'], 'all'));
  const [latestFirst, setLatestFirst] = useState(true);
  const { projectId, photoId, select } = useTableSelection();
  const folderInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const all = data?.books ?? [];
  const books = useMemo(() => sortRecords(filterProjects(all, domain), latestFirst), [all, domain, latestFirst]);
  const byBook = useMemo(() => {
    const m = new Map<string, Photo[]>();
    for (const p of tracks?.items ?? []) {
      const list = m.get(p.bookId);
      if (list) list.push(p);
      else m.set(p.bookId, [p]);
    }
    return m;
  }, [tracks]);

  // 고른 프로젝트가 필터에서 빠지면 선택을 푼다
  useEffect(() => {
    if (projectId && data && !books.some((b) => b.id === projectId)) select(null);
  }, [books, projectId, data, select]);

  const picked = (list: FileList | null) => {
    if (!list?.length) return;
    void dropOnLibrary(qc, groupsFromPicked(list));
  };
  const setDomain = (d: DomainFilter) => {
    savePref(DOMAIN_KEY, d);
    setDomainState(d);
  };
  const photoCount = books.reduce((n, b) => n + b.photoCount, 0);

  return (
    <section className="screen table-screen" aria-label="TABLE">
      <div className="crate-toolbar table-toolbar">
        <div className="left">
          <span className="label">01 / TABLE</span>
          <span className="count">
            {pad(books.length, 2)} <small>PROJECTS · {pad(photoCount, 2)} PHOTOS</small>
          </span>
          <div className="filter-tabs" role="radiogroup" aria-label="Domain">
            {DOMAINS.map(([d, label]) => (
              <button key={d} type="button" role="radio" aria-checked={domain === d} className={`filter-tab${domain === d ? ' active' : ''}`} onClick={() => setDomain(d)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="right">
          <button className="sort-btn" type="button" onClick={() => setLatestFirst((v) => !v)}>
            {latestFirst ? 'LATEST FIRST ↕' : 'OLDEST FIRST ↕'}
          </button>
          <button className="action-btn" type="button" onClick={() => folderInput.current?.click()}>
            <span className="mini-cross" />
            DROP FOLDER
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

      <div className="screen-body table-layout">
        <div className="pane table-pane" aria-label={mode === 'pile' ? 'Photo table' : 'Project index'}>
          {isLoading ? null : all.length === 0 ? (
            <div className="table-empty">
              <b>DROP YOUR FIELD FOLDERS</b>
              <span>답사 폴더(YYYY.MM_이름)를 이 창 어디에나 끌어다 놓으면, 사진이 테이블 위에 더미로 쏟아집니다.</span>
              <span className="muted">ONE FOLDER = ONE PROJECT / JPG · PNG · HEIC · DNG</span>
            </div>
          ) : books.length === 0 ? (
            <div className="table-empty">NO {domain === 'arch' ? 'ARCHITECTURE' : 'EXHIBITION'} PROJECTS ON THE TABLE</div>
          ) : mode === 'pile' ? (
            <TableCanvas books={books} byBook={byBook} numbers={numbers} projectId={projectId} photoId={photoId} onSelect={select} />
          ) : (
            <ProjectGrid books={books} byBook={byBook} numbers={numbers} projectId={projectId} onSelect={(id) => select(id)} />
          )}
        </div>
        <aside className="pane side-pane" aria-label="Project panel">
          <ScanMonitor onFollow={(bookId, id) => select(bookId, id)} />
          <ProjectPanel
            book={books.find((b) => b.id === projectId) ?? null}
            no={projectId ? (numbers.get(projectId) ?? '···') : null}
            photos={projectId ? (byBook.get(projectId) ?? []) : []}
            photoId={photoId}
            onFocus={(id) => select(projectId, id)}
            onClose={() => select(null)}
            totals={{ projects: books.length, photos: photoCount, pending: books.reduce((n, b) => n + b.pendingCount, 0) }}
            onPickFolder={() => folderInput.current?.click()}
          />
        </aside>
      </div>
    </section>
  );
}

/** PILE 모드: 테이블 위 사진 더미들 */
function TableCanvas({
  books,
  byBook,
  numbers,
  projectId,
  photoId,
  onSelect,
}: {
  books: BookSummary[];
  byBook: Map<string, Photo[]>;
  numbers: Map<string, string>;
  projectId: string | null;
  photoId: string | null;
  onSelect: (projectId: string, photoId: string | null) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 표지 사진이 더미 맨 위
  const ordered = useMemo(
    () =>
      books.map((b) => {
        const list = byBook.get(b.id) ?? [];
        const cover = b.coverPhoto?.id;
        return { book: b, photos: cover ? [...list.filter((p) => p.id === cover), ...list.filter((p) => p.id !== cover)] : list };
      }),
    [books, byBook],
  );
  const photoById = useMemo(() => new Map(ordered.flatMap((o) => o.photos.map((p) => [p.id, p] as const))), [ordered]);
  const layout = useMemo(() => tableLayout(ordered.filter((o) => o.photos.length).map((o) => ({ id: o.book.id, keys: o.photos.map((p) => p.id) })), width || 900), [ordered, width]);
  const bookById = new Map(books.map((b) => [b.id, b]));

  return (
    <div ref={box} className={`table-canvas${projectId ? ' has-focus' : ''}`} style={{ height: layout.height }}>
      {width > 0 &&
        layout.items.map((it, i) => {
          const p = photoById.get(it.key)!;
          const b = bookById.get(it.projectId)!;
          const focus = projectId === it.projectId;
          return (
            <button
              key={it.key}
              type="button"
              className={`table-photo${focus ? ' focus' : ''}${photoId === p.id ? ' picked' : ''}${p.analysisStatus === 'processing' ? ' scanning' : ''}${p.analysisStatus === 'pending' ? ' waiting' : ''}`}
              style={{ left: it.x, top: it.y, width: it.w, height: it.h, zIndex: focus ? it.z + 5000 : it.z, ['--rot' as string]: `${it.rot}deg`, ['--delay' as string]: `${Math.min(i, 60) * 12}ms` }}
              onClick={() => onSelect(it.projectId, p.id)}
              data-lock=""
              data-lock-label={`SCAN / PRJ-${numbers.get(b.id) ?? '···'} / ${b.title}`}
              aria-label={`${b.title} — ${p.title || p.filename}`}
            >
              <img src={fileUrl(p.thumbKey)} alt="" loading="lazy" decoding="async" draggable={false} />
              {p.analysisStatus === 'processing' && <i className="table-scan" aria-hidden="true" />}
            </button>
          );
        })}
      {width > 0 &&
        layout.piles.map((pl) => {
          const b = bookById.get(pl.id)!;
          return (
            <button key={pl.id} type="button" className={`table-label${projectId === pl.id ? ' focus' : ''}`} style={{ left: pl.labelX, top: pl.labelY }} onClick={() => onSelect(pl.id, null)}>
              <b>{numbers.get(pl.id) ?? '···'}</b>
              <span>{b.title}</span>
              <small>
                {kindLabel(b.category)} · {pad(pl.total, 2)}
                {pl.total > pl.shown ? ` (+${pl.total - pl.shown})` : ''}
              </small>
            </button>
          );
        })}
    </div>
  );
}

/** GRID 모드: 프로젝트 카드 격자 (표지 + 작은 사진 4장) */
function ProjectGrid({ books, byBook, numbers, projectId, onSelect }: { books: BookSummary[]; byBook: Map<string, Photo[]>; numbers: Map<string, string>; projectId: string | null; onSelect: (id: string) => void }) {
  return (
    <div className="project-grid">
      {books.map((b) => {
        const photos = byBook.get(b.id) ?? [];
        const cover = b.coverPhoto?.thumbKey ?? photos[0]?.thumbKey;
        const minis = photos.filter((p) => p.id !== b.coverPhoto?.id).slice(0, 4);
        return (
          <button key={b.id} type="button" className={`project-card${projectId === b.id ? ' focus' : ''}`} onClick={() => onSelect(b.id)} data-lock="" data-lock-label={`PRJ-${numbers.get(b.id) ?? '···'} / ${b.title}`}>
            <span className="project-cover">{cover ? <img src={fileUrl(cover)} alt="" loading="lazy" /> : <span className="project-cover-empty">NO PHOTOS</span>}</span>
            <span className="project-minis">
              {minis.map((p) => (
                <img key={p.id} src={fileUrl(p.thumbKey)} alt="" loading="lazy" />
              ))}
            </span>
            <span className="project-meta">
              <b>{numbers.get(b.id) ?? '···'}</b>
              <strong>{b.title}</strong>
              <small>
                {b.visitYm ?? 'UNDATED'} · {kindLabel(b.category)} · {pad(b.photoCount, 2)} PHOTOS{b.pendingCount ? ` · ${b.pendingCount} SCANNING` : ''}
              </small>
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** 폴더 없이 놓은 사진: 프로젝트 이름을 물어본다 (촬영 날짜로 "2026.03 답사" 제안) */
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
      <span className="eyebrow section-kicker">NEW PROJECT / {pad(loose.files.length, 2)} PHOTOS</span>
      <input
        className="add-tag-input"
        autoFocus
        value={name}
        placeholder="YYYY.MM_TITLE"
        onChange={(e) => setName(e.target.value)}
        onFocus={(e) => e.target.select()}
        onKeyDown={(e) => e.key === 'Escape' && setLoose(null)}
        aria-label="새 프로젝트 이름"
      />
      <button type="submit" className="action-btn signal-btn" disabled={busy || !name.trim()}>
        {busy && <span className="spinner" />}CREATE PROJECT ↵
      </button>
      <button type="button" className="action-btn" onClick={() => setLoose(null)}>
        CANCEL
      </button>
    </form>
  );
}
