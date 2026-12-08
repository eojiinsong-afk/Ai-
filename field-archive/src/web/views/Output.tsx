import { useMemo } from 'react';
import { TrayPanel } from '../components/Tray';
import { ledgerUrl } from '../lib/api';
import { useBooks } from '../lib/queries';
import { sortRecords } from '../lib/records';
import { autoTitle, groupEntries } from '../lib/tray';
import { useTray } from '../lib/tray-store';

/**
 * 출력 (초록) — A4 세로 흑백 PDF (한 쪽에 도판 2장 · 라벨 상자 · © 2026 EOJIN) 와 기록대장 CSV.
 * 왼쪽에서 문헌철을 담고(열람 화면 도판 카드의 [+ 열람·복사함] 으로 한 장씩도), 오른쪽에서 순서·제목을 고른다.
 */
export function OutputView() {
  const { data } = useBooks();
  const entries = useTray((s) => s.entries);
  const keywords = useTray((s) => s.keywords);
  const customTitle = useTray((s) => s.customTitle);
  const busy = useTray((s) => s.busy);
  const books = useMemo(() => sortRecords(data?.books ?? [], true), [data]);
  const titles = useMemo(() => new Map(books.map((b) => [b.id, b])), [books]);
  const groups = groupEntries(entries);
  const title = customTitle ?? autoTitle(keywords, groups.map((g) => titles.get(g.bookId)?.title ?? ''));
  const inTray = new Map(groups.map((g) => [g.bookId, g.entries.length]));
  const t = useTray.getState();

  return (
    <section className="screen output-screen" aria-label="출력">
      <header className="mono-head">
        <h1>출력</h1>
        <p>A4 세로 흑백 PDF · 기록대장 CSV</p>
      </header>

      <div className="output-grid">
        <div className="output-books">
          <div className="mono-toolbar">
            <span>문헌철 {books.length}</span>
            <span className="tools">
              <button type="button" className="text-btn" disabled={!books.length} onClick={() => void t.addRecords(books.map((b) => b.id))}>
                모두 담기
              </button>
              <a className="text-btn" href={ledgerUrl({ books: [] })} download>
                전체 CSV
              </a>
            </span>
          </div>
          <ol className="output-list">
            {books.map((b) => {
              const n = inTray.get(b.id) ?? 0;
              return (
                <li key={b.id} className={n ? 'on' : ''}>
                  <span className="call">{b.callNumber ?? '540.미분류'}</span>
                  <span className="title">{b.title}</span>
                  <span className="n">
                    {n ? `${n}/` : ''}
                    {b.photoCount}
                  </span>
                  <button type="button" className="text-btn" disabled={!b.photoCount || n === b.photoCount} onClick={() => void t.addRecords([b.id])}>
                    {n ? (n === b.photoCount ? '담김' : '나머지 담기') : '담기'}
                  </button>
                  {n > 0 && (
                    <button type="button" className="text-btn" onClick={() => t.removeGroup(b.id)}>
                      빼기
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
        </div>

        <div className="output-make">
          <TrayPanel title={title} titles={titles} />
          <div className="output-actions">
            <button type="button" className="submit-btn green" disabled={!entries.length || busy} onClick={() => void t.makePdf(title)}>
              {busy && <span className="spinner" />}
              {busy ? 'PDF 만드는 중…' : `PDF 만들기 · 도판 ${entries.length}`}
            </button>
            <a className={`text-btn${entries.length ? '' : ' disabled'}`} href={entries.length ? ledgerUrl({ photos: entries.map((e) => e.id) }) : undefined} download aria-disabled={!entries.length}>
              담은 것만 CSV
            </a>
            <button type="button" className="text-btn" disabled={!entries.length} onClick={() => t.clear()}>
              비우기
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
