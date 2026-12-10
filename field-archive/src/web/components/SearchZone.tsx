/**
 * 17단계: 검색 조닝 — 검색어가 있으면 2열 서류철 더미 위에 연한 회색 칸이 깔리고,
 * 그 키워드가 '붙은' 사진만 낱장으로 뜬다 (문헌철 통째가 아니라). 낱장마다 [+ 출력] · 전부 담기.
 * 사진을 누르면 그 사진이 든 서류철이 열린다.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { type CSSProperties, useMemo } from 'react';
import { api, fileUrl, type PlateHit } from '../lib/api';
import { useCatalog } from '../lib/catalog-store';
import { useClassTone } from '../lib/class-color';
import { matchFolder } from '../lib/folders';
import { snippetsOf } from '../lib/snippet';
import { useBooks } from '../lib/queries';
import { go } from '../lib/router';
import { useUi } from '../lib/store';
import { useTray } from '../lib/tray-store';

const inClass = (filter: string | null, name: string | null) => filter === null || (filter === '' ? !name : name === filter);

export function SearchZone() {
  const q = useUi((s) => s.q).trim();
  const cls = useCatalog((s) => s.filter);
  const { data: booksData } = useBooks();
  const tone = useClassTone();
  const entries = useTray((s) => s.entries);
  const inTray = useMemo(() => new Set(entries.map((e) => e.id)), [entries]);
  const res = useQuery({ queryKey: ['plates', q], queryFn: () => api.searchPlates(q), enabled: !!q, placeholderData: keepPreviousData });
  if (!q) return null;
  const books = new Map((booksData?.books ?? []).map((b) => [b.id, b]));
  const hits = (res.data?.items ?? []).filter((h) => inClass(cls, books.get(h.photo.bookId)?.className ?? null));
  const folders = (booksData?.books ?? []).filter((b) => inClass(cls, b.className) && matchFolder(b, q));
  const fresh = hits.filter((h) => !inTray.has(h.photo.id));

  const open = (h: PlateHit) => {
    useUi.getState().openPhoto(h.photo.id);
    go({ name: 'book', id: h.photo.bookId });
  };

  return (
    <section className="search-zone" aria-label={`검색 "${q}" 낱장`}>
      <header className="sz-head">
        <span className="sz-q">"{q}"</span>
        <span className="sz-count">{res.isFetching && !res.data ? '…' : `낱장 ${String(hits.length).padStart(2, '0')}`}</span>
        <button type="button" className="col-tool" disabled={!fresh.length} onClick={() => useTray.getState().addPhotos(fresh.map((h) => h.photo), [q])}>
          + 전부 출력
        </button>
        <button type="button" className="col-tool" onClick={() => useUi.getState().clearSearch()} aria-label="검색 닫기">
          ×
        </button>
      </header>
      {folders.length > 0 && (
        <ul className="sz-files" aria-label="찾은 서류철">
          {folders.slice(0, 12).map((b) => {
            const voice = b.dossier?.transcript ? snippetsOf(b.dossier.transcript, q, 1)[0] : undefined;
            return (
              <li key={b.id} style={{ '--fc': tone(b.className) } as CSSProperties}>
                <button type="button" onClick={() => go({ name: 'book', id: b.id })}>
                  <i className="sz-dot" aria-hidden="true" />
                  <span className="sz-fcall">{b.callNumber ?? '540.미분류'}</span>
                  <span className="sz-ftitle">{b.title}</span>
                  {voice && (
                    <span className="sz-voice">
                      ● {voice.pre}
                      <mark>{voice.hit}</mark>
                      {voice.post}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {hits.length === 0 ? (
        <p className="sz-empty">{res.isFetching ? '…' : '없음'}</p>
      ) : (
        <ol className="sz-grid">
          {hits.map((h) => {
            const b = books.get(h.photo.bookId);
            const on = inTray.has(h.photo.id);
            return (
              <li key={h.photo.id} className={`sz-card${on ? ' on' : ''}`} style={{ '--fc': tone(b?.className) } as CSSProperties}>
                <button type="button" className="sz-photo" onClick={() => open(h)} title={`${b?.title ?? ''} 열기`}>
                  <img src={fileUrl(h.photo.thumbKey)} alt="" loading="lazy" />
                </button>
                <span className="sz-call">{b?.callNumber ?? '540.미분류'}</span>
                <span className="sz-cap">{h.photo.plateCaption || h.photo.title || h.photo.filename}</span>
                {h.matched.length > 0 && (
                  <span className="sz-tags">
                    {h.matched.slice(0, 3).map((t) => (
                      <i key={t}>{t}</i>
                    ))}
                  </span>
                )}
                <button type="button" className={`sz-add${on ? ' on' : ''}`} onClick={() => useTray.getState().toggle(h.photo)} aria-pressed={on}>
                  {on ? '✓ 출력' : '+ 출력'}
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
