/**
 * 16단계: 떠 있는 포스트잇 묶음 — [검색] 과 [출력 바구니] 가 위아래로 붙어 다닌다.
 * 어느 쪽 머리를 잡고 끌어도 둘이 함께 움직이고(자리는 저장), 펼치기·접기는 따로 한다.
 * 맨 위 머리줄을 없앴으므로 검색 · 분류 색인(540.○○)은 [검색] 포스트잇 안에 있다. ⌘K 로 바로 연다.
 */
import { useEffect, useRef, useState } from 'react';
import { useCatalog } from '../lib/catalog-store';
import { safeStorage } from '../lib/prefs';
import { clampPos, useDock, useFoldState } from '../lib/dock-store';
import { useUi } from '../lib/store';
import { CatalogStrip } from './Catalog';
import { PostIt } from './PostIt';

const POS_KEY = 'far.postit';
type Pos = { x: number; y: number };

const narrow = () => typeof window !== 'undefined' && window.innerWidth < 700;

const loadPos = (): Pos => {
  try {
    const v = JSON.parse(safeStorage()?.getItem(POS_KEY) ?? 'null') as Partial<Pos> | null;
    if (v && Number.isFinite(v.x) && Number.isFinite(v.y)) return { x: v.x!, y: v.y! };
  } catch {
    /* 처음 자리 */
  }
  if (narrow()) return { x: window.innerWidth - 250, y: window.innerHeight - 190 };
  return { x: 16, y: 64 };
};

export function Dock() {
  const [pos, setPos] = useState<Pos>(loadPos);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ dx: number; dy: number; id: number } | null>(null);

  // 창 크기 · 펼침이 바뀌어도 화면 안에
  useEffect(() => {
    const fit = () => setPos((p) => clampPos(p, box.current?.offsetWidth, box.current?.offsetHeight));
    fit();
    window.addEventListener('resize', fit);
    const ro = typeof ResizeObserver === 'function' && box.current ? new ResizeObserver(fit) : null;
    if (ro && box.current) ro.observe(box.current);
    return () => {
      window.removeEventListener('resize', fit);
      ro?.disconnect();
    };
  }, []);

  const onDown = (e: React.PointerEvent) => {
    const t = e.target as HTMLElement;
    if (!t.closest('.postit-head') || t.closest('button, input, a')) return;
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

  return (
    <div ref={box} className="dock" style={{ left: pos.x, top: pos.y }} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
      <SearchNote />
      <PostIt />
    </div>
  );
}

/** [검색] 포스트잇: 제목·태그·설명·사진 속 글자 + 분류 색인. 결과는 가운데 열 서류철 더미에 바로 걸러진다 */
function SearchNote() {
  const q = useUi((s) => s.q);
  const setQ = useUi((s) => s.setQ);
  const clear = useUi((s) => s.clearSearch);
  const filter = useCatalog((s) => s.filter);
  const [folded, setFolded] = useFoldState('search');
  const [text, setText] = useState(q);
  const input = useRef<HTMLInputElement>(null);
  const wantFocus = useRef(false);

  useEffect(() => setText(q), [q]);
  useEffect(() => {
    const t = setTimeout(() => setQ(text), 180);
    return () => clearTimeout(t);
  }, [text, setQ]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        wantFocus.current = true;
        useDock.getState().setFolded('search', false);
        input.current?.focus();
        input.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => {
    if (!folded && wantFocus.current) {
      wantFocus.current = false;
      input.current?.focus();
    }
  }, [folded]);

  const reset = () => {
    setText('');
    clear();
    useCatalog.getState().setFilter(null);
  };
  const active = !!q.trim() || filter !== null;
  // 접혀 있어도 지금 거르고 있는 말 · 분류가 머리에 보인다
  const summary = [q.trim(), filter === null ? '' : filter === '' ? '미분류' : `540.${filter}`].filter(Boolean).join(' · ');

  return (
    <section className={`postit note-search${folded ? ' folded' : ''}${active ? ' active' : ''}`} aria-label="검색">
      <header className="postit-head" title="잡고 끌어서 옮기기 (출력 바구니와 함께 움직임)">
        <span className="postit-title">검색</span>
        <span className="note-summary">{folded ? summary : ''}</span>
        {active && (
          <button type="button" className="postit-fold" onClick={reset} aria-label="검색 지우기" title="검색 · 분류 지우기">
            ×
          </button>
        )}
        <button type="button" className="postit-fold" onClick={() => setFolded(!folded)} aria-expanded={!folded} aria-label={folded ? '펼치기' : '접기'}>
          {folded ? '+' : '–'}
        </button>
      </header>
      {!folded && (
        <div className="note-body">
          <input
            ref={input}
            className="note-input"
            type="search"
            placeholder="⌘K"
            autoComplete="off"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setText('');
                clear();
                input.current?.blur();
              }
            }}
            aria-label="통합 검색 (⌘K)"
            title="제목·태그·설명·사진 속 글자"
          />
          <CatalogStrip />
        </div>
      )}
    </section>
  );
}
