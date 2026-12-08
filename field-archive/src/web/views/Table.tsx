import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ProjectPanel } from '../components/ProjectPanel';
import { api, ledgerUrl, type Photo } from '../lib/api';
import { createBookForLoose, dropOnLibrary, groupsFromPicked } from '../lib/drop-actions';
import { type DomainFilter, filterProjects, readPref, savePref } from '../lib/prefs';
import { useAllTracks, useBooks, useRecordNumbers } from '../lib/queries';
import { pad, sortRecords } from '../lib/records';
import { showError, useUi } from '../lib/store';
import { useTableSelection } from '../lib/table-store';
import { ScanMonitor } from '../components/ScanMonitor';
import { FicheCard } from '../components/Fiche';
import { inClass, useCatalog } from '../lib/catalog-store';

const DOMAINS: ReadonlyArray<[DomainFilter, string]> = [
  ['all', 'ALL'],
  ['arch', 'ARCH'],
  ['exh', 'EXH'],
];
const DOMAIN_KEY = 'far.table.domain';

/**
 * 01 TABLE — 올린 사진 더미들이 섞여 놓인 작업 테이블.
 * 문헌철마다 반듯한 3:2 마이크로피시 시트(위 서지 띠 + 아래 필름 바탕 도판 4×2) 격자.
 * 사진(또는 카드)을 누르면 오른쪽 패널에 그 프로젝트 정보와 관련 사진이 뜬다.
 */
export function TableView() {
  const qc = useQueryClient();
  const { data, isLoading } = useBooks();
  const { data: tracks } = useAllTracks();
  const numbers = useRecordNumbers();
  const [domain, setDomainState] = useState<DomainFilter>(() => readPref(DOMAIN_KEY, ['all', 'arch', 'exh'], 'all'));
  const [latestFirst, setLatestFirst] = useState(true);
  const { projectId, photoId, select } = useTableSelection();
  const folderInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const all = data?.books ?? [];
  const cls = useCatalog((s) => s.filter);
  const books = useMemo(() => sortRecords(filterProjects(all, domain), latestFirst).filter((b) => inClass(cls, b.className)), [all, domain, latestFirst, cls]);
  const [airdrop, setAirdrop] = useState(false);
  const intake = async () => {
    setAirdrop(true);
    try {
      const r = await api.airdropIntake();
      useUi.getState().toast(`AIRDROP 접수 — 도판 ${r.added}장${r.audio ? ` · 음성 '${r.audio}'` : ''} → 통합 분석을 시작합니다`);
      useCatalog.getState().setRunning(r.book.id, true);
      void qc.invalidateQueries({ queryKey: ['books'] });
      select(r.book.id);
    } catch (err) {
      showError(err);
    } finally {
      setAirdrop(false);
    }
  };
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
    <section className="screen table-screen" aria-label="서고함">
      <div className="crate-toolbar table-toolbar">
        <div className="left">
          <span className="label">01 / 서고함</span>
          <span className="count">
            {pad(books.length, 2)} <small>문헌철 · {pad(photoCount, 2)} 도판</small>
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
            {latestFirst ? '최근 접수순 ↕' : '오래된 순 ↕'}
          </button>
          <a className="action-btn" href={ledgerUrl({ books: cls === null ? [] : books.map((b) => b.id) })} download title="기록대장 CSV (엑셀에서 바로 열림)">
            ⤓ 기록대장 CSV
          </a>
          <button className="action-btn" type="button" onClick={() => folderInput.current?.click()}>
            <span className="mini-cross" />
            폴더 접수
          </button>
          <button className="action-btn" type="button" onClick={() => fileInput.current?.click()} title="도판 여러 장 + 음성 메모 1개 또는 글 메모(.txt)">
            <span className="mini-cross" />
            신규 접수
          </button>
          <button className="action-btn primary airdrop-btn" type="button" onClick={() => void intake()} disabled={airdrop} title="최근 10분 안에 받은 폴더(~/Downloads)로 들어온 사진·음성을 새 문헌철로 접수">
            {airdrop ? <span className="spinner" /> : <span aria-hidden="true">↓</span>}
            AIRDROP 접수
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
            accept="image/*,.heic,.heif,.dng,.m4a,.mp3,.wav,.aac,.txt,.md"
            onChange={(e) => {
              picked(e.target.files);
              e.target.value = '';
            }}
          />
        </div>
      </div>

      <LoosePrompt onCreate={(name) => createBookForLoose(qc, name)} />

      <div className="screen-body table-layout">
        <div className="pane table-pane" aria-label="문헌철 마이크로피시">
          {isLoading ? null : all.length === 0 ? (
            <div className="table-empty">
              <b>서고가 비어 있습니다 — 신규 접수</b>
              <span>답사 폴더(YYYY.MM_이름)를 끌어다 놓거나, 아이폰에서 AirDrop 으로 보낸 뒤 [↓ AIRDROP 접수]를 누르세요.</span>
              <span className="muted">폴더 하나 = 문헌철 하나 / 도판 JPG · PNG · HEIC · DNG + 음성 메모 M4A · 글 메모 TXT</span>
            </div>
          ) : books.length === 0 ? (
            <div className="table-empty">{cls !== null ? `${cls ? `540.${cls}` : '미분류'} 분류에 해당하는 문헌철이 없습니다` : `NO ${domain === 'arch' ? 'ARCHITECTURE' : 'EXHIBITION'} 문헌철`}</div>
          ) : (
            <div className="fiche-grid">
              {books.map((b) => (
                <FicheCard key={b.id} book={b} photos={byBook.get(b.id) ?? []} focus={projectId === b.id} pickedId={photoId} onSelect={select} />
              ))}
            </div>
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
      <span className="eyebrow section-kicker">신규 문헌철 / 도판 {pad(loose.files.length, 2)}{loose.side?.length ? ` + 메모 ${loose.side.length}` : ''}</span>
      <input
        className="add-tag-input"
        autoFocus
        value={name}
        placeholder="YYYY.MM_TITLE"
        onChange={(e) => setName(e.target.value)}
        onFocus={(e) => e.target.select()}
        onKeyDown={(e) => e.key === 'Escape' && setLoose(null)}
        aria-label="새 문헌철 이름"
      />
      <button type="submit" className="action-btn signal-btn" disabled={busy || !name.trim()}>
        {busy && <span className="spinner" />}문헌철 만들기 ↵
      </button>
      <button type="button" className="action-btn" onClick={() => setLoose(null)}>
        취소
      </button>
    </form>
  );
}
