import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useCatalog } from '../lib/catalog-store';
import { useClassTone } from '../lib/class-color';

const NEW_MS = 10 * 60_000; // 새로 등재된 지 10분 동안 [NEW]

/** 머리줄 아래 분류 색인 띠: 전체 (N) · 540.시장 (N) … 누르면 그 분류만 */
export function CatalogStrip() {
  const { data } = useQuery({ queryKey: ['catalog'], queryFn: api.catalog, staleTime: 10_000 });
  const filter = useCatalog((s) => s.filter);
  const setFilter = useCatalog((s) => s.setFilter);
  const fresh = useCatalog((s) => s.newClasses);
  const tone = useClassTone();
  if (!data) return <nav className="catalog-strip" aria-label="분류 색인" />;
  const now = Date.now();
  return (
    <nav className="catalog-strip" aria-label="분류 색인">
      <span className="catalog-key">INDEX</span>
      <button type="button" className={`catalog-chip${filter === null ? ' on' : ''}`} onClick={() => setFilter(null)} aria-pressed={filter === null}>
        전체 <small>({data.total})</small>
      </button>
      {data.classes.filter((c) => c.count > 0 || filter === c.name).map((c) => {
        const isNew = (fresh[c.name] ?? 0) > now - NEW_MS;
        return (
          <button key={c.name} type="button" className={`catalog-chip${filter === c.name ? ' on' : ''}${isNew ? ' is-new' : ''}`} onClick={() => setFilter(filter === c.name ? null : c.name)} aria-pressed={filter === c.name}>
            <i className="chip-tone" style={{ background: tone(c.name) }} aria-hidden="true" />
            540.{c.name} <small>({c.count})</small>
            {isNew && <b className="new-badge">NEW</b>}
          </button>
        );
      })}
      {data.unclassified > 0 && (
        <button type="button" className={`catalog-chip muted${filter === '' ? ' on' : ''}`} onClick={() => setFilter(filter === '' ? null : '')} aria-pressed={filter === ''}>
          <i className="chip-tone" style={{ background: tone(null) }} aria-hidden="true" />
          미분류 <small>({data.unclassified})</small>
        </button>
      )}
    </nav>
  );
}

/** 알림 줄기 안의 알림: 신규 분류 등재: 540.○○ (서고 색인 반영) */
export function ClassStamp() {
  const stamp = useCatalog((s) => s.stamp);
  const clear = useCatalog((s) => s.clearStamp);
  if (!stamp) return null;
  return (
    <button type="button" className="class-stamp" key={stamp.at} onClick={clear}>
      <span className="class-stamp-mark" aria-hidden="true" />
      <span>
        신규 분류 등재: <b>540.{stamp.name}</b> <small>(서고 색인 반영)</small>
      </span>
      <small className="class-stamp-call">{stamp.callNumber}</small>
    </button>
  );
}
