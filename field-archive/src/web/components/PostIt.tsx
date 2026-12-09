import { useEffect, useMemo, useRef, useState } from 'react';
import { fileUrl, ledgerUrl } from '../lib/api';
import { safeStorage } from '../lib/prefs';
import { useBooks } from '../lib/queries';
import { autoTitle, formatBytes, groupEntries } from '../lib/tray';
import { type ExportDone, useTray } from '../lib/tray-store';

const POS_KEY = 'far.postit';
const SHARE_TITLE = 'ARCHIVIST Export';

type Pos = { x: number; y: number };
const loadPos = (): Pos => {
  try {
    const v = JSON.parse(safeStorage()?.getItem(POS_KEY) ?? 'null') as Partial<Pos> | null;
    if (v && Number.isFinite(v.x) && Number.isFinite(v.y)) return { x: v.x!, y: v.y! };
  } catch {
    /* 처음 자리 */
  }
  // 휴대폰처럼 좁으면 처음에는 오른쪽 아래 (머리·검색을 가리지 않게)
  if (typeof window !== 'undefined' && window.innerWidth < 700) return { x: window.innerWidth - 250, y: window.innerHeight - 150 };
  return { x: 16, y: 104 };
};
const clampPos = (p: Pos, w = 280, h = 60): Pos => ({
  x: Math.min(Math.max(0, p.x), Math.max(0, window.innerWidth - w)),
  y: Math.min(Math.max(0, p.y), Math.max(0, window.innerHeight - h)),
});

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
 * 13단계 출력 바구니 — 떠 있는 노란 포스트잇 (#F9F4B8 · 모서리 0). 머리를 잡고 끌어 옮긴다 (자리는 저장).
 * [+ 출력 담기] 로 담은 도판이 줄마다 (작은 사진 · 타자기 청구기호 · ×).
 * 빈 원 ○ 를 누르면 서류철 모양 PDF 를 만들고 → 맥 공유 창(AirDrop)을 연다. 공유 창이 없으면 바로 내려받는다.
 */
export function PostIt() {
  const entries = useTray((s) => s.entries);
  const keywords = useTray((s) => s.keywords);
  const customTitle = useTray((s) => s.customTitle);
  const busy = useTray((s) => s.busy);
  const done = useTray((s) => s.done);
  const { data } = useBooks();
  const books = useMemo(() => new Map((data?.books ?? []).map((b) => [b.id, b])), [data]);
  const groups = groupEntries(entries);
  const title = customTitle ?? autoTitle(keywords, groups.map((g) => books.get(g.bookId)?.title ?? ''));

  const [pos, setPos] = useState<Pos>(loadPos);
  const [folded, setFolded] = useState(() => typeof window !== 'undefined' && window.innerWidth < 700);
  const [status, setStatus] = useState<string>('');
  const [retryShare, setRetryShare] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ dx: number; dy: number; id: number } | null>(null);

  // 창 크기가 바뀌어도 화면 안에
  useEffect(() => {
    const fit = () => setPos((p) => clampPos(p, box.current?.offsetWidth, box.current?.offsetHeight));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  const onDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    drag.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y, id: e.pointerId };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    setPos(clampPos({ x: e.clientX - d.dx, y: e.clientY - d.dy }, box.current?.offsetWidth, box.current?.offsetHeight));
  };
  const onUp = (e: React.PointerEvent) => {
    if (!drag.current) return;
    drag.current = null;
    (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
    try {
      safeStorage()?.setItem(POS_KEY, JSON.stringify(pos));
    } catch {
      /* 이번 창에서만 */
    }
  };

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
    <aside
      ref={box}
      className={`postit${folded ? ' folded' : ''}`}
      style={{ left: pos.x, top: pos.y }}
      aria-label="출력 바구니"
    >
      <header className="postit-head" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} title="잡고 끌어서 옮기기">
        <span className="postit-title">출력 바구니</span>
        <span className="postit-count">{String(entries.length).padStart(2, '0')}</span>
        <button type="button" className="postit-fold" onClick={() => setFolded((v) => !v)} aria-expanded={!folded} aria-label={folded ? '펼치기' : '접기'}>
          {folded ? '+' : '–'}
        </button>
      </header>
      {!folded && (
        <>
          {entries.length === 0 ? (
            <p className="postit-empty">사진·서류철의 [+ 출력 담기] 로 담으면 여기에 쌓입니다.</p>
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
            <span className="postit-hint">{busy ? 'PDF 만드는 중…' : '← 누르면 서류철 PDF → 공유 · AirDrop'}</span>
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
    </aside>
  );
}
