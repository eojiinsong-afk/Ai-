import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { PhotoCard } from '../components/PhotoCard';
import { api } from '../lib/api';
import { domainLabel } from '../lib/format';
import { useUi } from '../lib/store';

/** 통합 검색 결과: 검색어 + 태그 겹쳐 찾기 + 분야 */
export function SearchView() {
  const q = useUi((s) => s.q);
  const tags = useUi((s) => s.tags);
  const domain = useUi((s) => s.domain);
  const scope = useUi((s) => s.scopeBookId);
  const toggleTag = useUi((s) => s.toggleTag);
  const setDomain = useUi((s) => s.setDomain);
  const setScope = useUi((s) => s.setScope);

  const params = { q, tags, domain, bookId: scope };
  const { data, isFetching } = useQuery({ queryKey: ['search', params], queryFn: () => api.search(params), placeholderData: keepPreviousData });
  const { data: tagData } = useQuery({ queryKey: ['tags', domain, scope], queryFn: () => api.tags({ domain, bookId: scope }) });
  const { data: books } = useQuery({ queryKey: ['books'], queryFn: api.books });
  const bookName = useMemo(() => new Map((books?.books ?? []).map((b) => [b.id, b.visitYm ? `${b.title} · ${b.visitYm}` : b.title])), [books]);

  const topTags = (tagData?.tags ?? []).filter((t) => t.kind === 'standard').slice(0, 28);
  const termTags = (data?.termTags ?? []).filter((t) => t.tag && !tags.includes(t.tag));

  return (
    <>
      <div className="filters glass">
        <div className="row">
          <span className="label">DOMAIN</span>
          <div className="seg">
            {([null, '건축', '전시'] as const).map((d) => (
              <button key={d ?? 'all'} type="button" className={domain === d ? 'on' : ''} onClick={() => setDomain(d)}>
                {d ? domainLabel(d) : 'ALL'}
              </button>
            ))}
          </div>
          {scope && (
            <button type="button" className="chip ghost on" onClick={() => setScope(null)}>
              IN: {bookName.get(scope) ?? 'THIS BOOK'} ×
            </button>
          )}
        </div>
        <div className="row" style={{ alignItems: 'flex-start' }}>
          <span className="label" style={{ paddingTop: 2 }}>
            TAGS
          </span>
          <div className="chips" style={{ flex: 1 }}>
            {tags.map((t) => (
              <button key={t} type="button" className="chip lg" onClick={() => toggleTag(t)} title="빼기">
                {t} ×
              </button>
            ))}
            {topTags
              .filter((t) => !tags.includes(t.tag))
              .map((t) => (
                <button key={t.tag} type="button" className="chip ghost" onClick={() => toggleTag(t.tag)}>
                  {t.tag} <span className="n">{t.count}</span>
                </button>
              ))}
          </div>
        </div>
      </div>

      <div className="result-head">
        <h2>{q.trim() ? 'RESULTS' : 'TAG FILTER'}</h2>
        {q.trim() && <span style={{ fontWeight: 700 }}>‘{q.trim()}’</span>}
        <span className="faint">{data ? `${data.total.toLocaleString()} PHOTOS` : ''}</span>
        {isFetching && <span className="spinner" />}
        {termTags.length > 0 && (
          <span className="faint" style={{ fontSize: 12, display: 'inline-flex', gap: 6, alignItems: 'center' }}>
            {termTags.map((t) => (
              <span key={t.term}>
                ‘{t.term}’ → <b style={{ color: '#fff' }}>{t.tag}</b>
              </span>
            ))}
          </span>
        )}
      </div>

      {data && data.total === 0 ? (
        <div className="empty-state glass">
          <b className="num">NO MATCH</b>
          다른 말로 찾아보거나 태그·분야 조건을 빼 보세요.
        </div>
      ) : (
        <div className="grid">
          {(data?.items ?? []).map((p, i) => (
            <PhotoCard key={p.id} index={i + 1} photo={p} bookLabel={bookName.get(p.bookId)} />
          ))}
        </div>
      )}
    </>
  );
}
