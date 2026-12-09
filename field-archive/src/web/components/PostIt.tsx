import { useMemo, useState } from 'react';
import { fileUrl, ledgerUrl } from '../lib/api';
import { useBooks } from '../lib/queries';
import { autoTitle, formatBytes, groupEntries } from '../lib/tray';
import { type ExportDone, useTray } from '../lib/tray-store';
import { useFoldState } from '../lib/dock-store';

const SHARE_TITLE = 'ARCHIVIST Export';

/** 브라우저가 이 파일을 공유 창(AirDrop)으로 넘길 수 있는지 */
const canShareFile = (f: File | null): f is File => !!f && typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (navigator.canShare?.({ files: [f] }) ?? false);

/** a[download] 를 눌러 내려받기 (공유 창이 없는 브라우저) */
const download = (done: ExportDone) => {
  const a = document.createElement('a');
  a.href = `${done.url}?download=1`;
  a.download = done.file;
  document.body.appendChild(a);
  a.click();
  a.remove();
};

/**
 * 13단계 출력 바구니 — 노란 포스트잇 (#F9F4B8 · 모서리 0). 16단계부터 검색 포스트잇과 한 묶음(Dock)으로 붙어 다닌다.
 * [+ 출력 담기] 로 담은 도판이 줄마다 (작은 사진 · 타자기 청구기호 · ×).
 * 빈 원 ○ 를 누르면 서류철 모양 PDF 를 만들고 → 맥 공유 창(AirDrop)을 연다. 공유 창이 없으면 바로 내려받는다.
 */
export function PostIt() {
  const entries = useTray((s) => s.entries);
  const keywords = useTray((s) => s.keywords);
  const customTitle = useTray((s) => s.customTitle);
  const busy = useTray((s) => s.busy);
  const orientation = useTray((s) => s.orientation);
  const done = useTray((s) => s.done);
  const { data } = useBooks();
  const books = useMemo(() => new Map((data?.books ?? []).map((b) => [b.id, b])), [data]);
  const groups = groupEntries(entries);
  const title = customTitle ?? autoTitle(keywords, groups.map((g) => books.get(g.bookId)?.title ?? ''));

  const [folded, setFolded] = useFoldState('tray');
  const [status, setStatus] = useState<string>('');
  const [retryShare, setRetryShare] = useState(false);

  const share = async (d: ExportDone) => {
    if (!canShareFile(d.share)) return false;
    try {
      await navigator.share({ files: [d.share], title: SHARE_TITLE });
      setStatus('공유 창을 열었습니다 — AirDrop 을 고르세요');
      setRetryShare(false);
    } catch (err) {
      const name = (err as Error).name;
      if (name === 'AbortError') setStatus('공유를 닫았습니다 — 아래에서 내려받을 수 있습니다');
      else {
        // PDF 를 만드는 동안 '누른 순간'이 지나면 Safari 가 막는다 → 한 번 더 누르면 열린다
        setStatus('PDF 준비 완료 — [공유 · AirDrop] 을 한 번 더 눌러 주세요');
        setRetryShare(true);
      }
    }
    return true;
  };

  const fire = async () => {
    if (busy) return;
    if (!entries.length) {
      setStatus('비어 있습니다 — 사진·서류철의 [+ 출력 담기] 로 담아 주세요');
      return;
    }
    setRetryShare(false);
    useTray.getState().closeDone();
    setStatus(`PDF 만드는 중… 도판 ${entries.length}장`);
    const d = await useTray.getState().makePdf(title);
    if (!d) {
      setStatus('PDF 를 만들지 못했습니다 — 알림을 확인해 주세요');
      return;
    }
    if (await share(d)) return;
    download(d);
    setStatus(`내려받았습니다 · ${d.pages}쪽 (이 브라우저는 공유 창이 없습니다)`);
  };

  return (
    <section className={`postit note-tray${folded ? ' folded' : ''}`} aria-label="출력 바구니">
      <header className="postit-head" title="잡고 끌어서 옮기기 (검색과 함께 움직임)">
        <span className="postit-title">출력 바구니</span>
        <span className="postit-count">{String(entries.length).padStart(2, '0')}</span>
        <button type="button" className="postit-fold" onClick={() => setFolded(!folded)} aria-expanded={!folded} aria-label={folded ? '펼치기' : '접기'}>
          {folded ? '+' : '–'}
        </button>
      </header>
      {!folded && (
        <>
          {entries.length === 0 ? (
            <p className="postit-empty">비어 있음</p>
          ) : (
            <ol className="postit-rows">
              {entries.map((e) => {
                const b = books.get(e.bookId);
                const no = groups.find((g) => g.bookId === e.bookId)?.entries.indexOf(e) ?? 0;
                return (
                  <li key={e.id}>
                    <img src={fileUrl(e.thumbKey)} alt="" loading="lazy" />
                    <span className="postit-call">{b?.callNumber ?? '540.미분류'}</span>
                    <span className="postit-pl">PL.{String(no + 1).padStart(2, '0')}</span>
                    <button type="button" className="postit-x" onClick={() => useTray.getState().remove([e.id])} aria-label={`${e.title || e.filename} 빼기`}>
                      ×
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
          <div className="postit-foot">
            <button
              type="button"
              className={`print-circle${busy ? ' busy' : ''}`}
              onClick={() => void fire()}
              disabled={busy}
              aria-label="서류철 PDF 만들고 공유 (AirDrop)"
              title="서류철 PDF 만들기 → 공유 · AirDrop"
            />
            <span className="postit-hint">{busy ? 'PDF 만드는 중…' : 'PDF → 공유'}</span>
            <span className="orient-pick" role="radiogroup" aria-label="A4 방향">
              {(['portrait', 'landscape'] as const).map((o) => (
                <button
                  key={o}
                  type="button"
                  role="radio"
                  aria-checked={orientation === o}
                  className={`orient-btn ${o}${orientation === o ? ' on' : ''}`}
                  onClick={() => useTray.getState().setOrientation(o)}
                  title={o === 'portrait' ? 'A4 세로 — 도판 2장 위아래' : 'A4 가로 — 도판 2장 좌우'}
                >
                  <i aria-hidden />
                  {o === 'portrait' ? '세로' : '가로'}
                </button>
              ))}
            </span>
            {entries.length > 0 && (
              <button type="button" className="postit-clear" onClick={() => useTray.getState().clear()}>
                비우기
              </button>
            )}
          </div>
          {status && (
            <p className="postit-status" role="status" aria-live="polite">
              {status}
            </p>
          )}
          {done && (
            <div className="postit-done">
              <span className="postit-file">
                {done.file} · {done.pages}쪽 · {formatBytes(done.bytes)}
              </span>
              <span className="postit-links">
                {canShareFile(done.share) && (
                  <button type="button" className={retryShare ? 'hot' : ''} onClick={() => void share(done)}>
                    공유 · AirDrop
                  </button>
                )}
                <a href={`${done.url}?download=1`} download={done.file}>
                  ⤓ 내려받기
                </a>
                <a href={done.url} target="_blank" rel="noreferrer">
                  열기 ↗
                </a>
                <a href={ledgerUrl({ photos: entries.map((e) => e.id) })} download>
                  CSV
                </a>
              </span>
            </div>
          )}
        </>
      )}
    </section>
  );
}
