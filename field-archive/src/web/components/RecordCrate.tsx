import { useEffect, useMemo, useRef, useState } from 'react';
import type { BookSummary } from '../lib/api';
import { clampIndex, crateSlots, sectionAt, slotPose, type YearSection, yearSections } from '../lib/crate';
import { useCratePrefs } from '../lib/crate-prefs';
import { latDms } from '../lib/geo';
import { domainWord, pad } from '../lib/records';
import { go } from '../lib/router';
import { useTray } from '../lib/tray-store';
import { Jacket } from './Jacket';

interface Props {
  books: BookSummary[];
  numbers: Map<string, string>;
  lats: Map<string, number>;
}

/** 칸막이 탭은 실제 인덱스 카드처럼 왼쪽·가운데·오른쪽으로 엇갈려 꽂힌다 */
const TAB_POS = ['4%', '37%', '70%'];

const flatQuery = '(prefers-reduced-motion: reduce), (hover: none)';
function useFlat() {
  const [flat, setFlat] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(flatQuery).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(flatQuery);
    if (!mq) return;
    const on = () => setFlat(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return flat;
}

/**
 * 3D 레코드 상자 — 연도 칸막이 사이에 LP 가 세워져 꽂혀 있고, 한 장씩 앞으로 들어 올려 본다.
 * 넘기기: 휠·트랙패드 / ← → 키 / 끌기 / 뒤에 꽂힌 장 누르기.  열기: 들린 장 누르기 · Enter.
 */
export function RecordCrate({ books, numbers, lats }: Props) {
  const flat = useFlat();
  const focusId = useCratePrefs((s) => s.focusId);
  const setFocusId = useCratePrefs((s) => s.setFocusId);
  const slots = useMemo(() => crateSlots(books), [books]);
  const sections = useMemo(() => yearSections(books), [books]);
  const found = books.findIndex((b) => b.id === focusId);
  const focus = found >= 0 ? found : 0;
  const focusAt = slots.find((s) => s.kind === 'record' && s.index === focus)?.at ?? 0;
  const current = books[focus];
  const section = sectionAt(sections, focus);
  const stage = useRef<HTMLDivElement>(null);
  const focusRef = useRef(focus);
  focusRef.current = focus;
  const booksRef = useRef(books);
  booksRef.current = books;

  const jump = (i: number) => {
    const list = booksRef.current;
    const b = list[clampIndex(i, list.length)];
    if (b) setFocusId(b.id);
  };
  const step = (n: number) => jump(focusRef.current + n);
  const open = (b: BookSummary | undefined) => b && go({ name: 'book', id: b.id });

  // 휠·트랙패드: 조금 굴리면 한 장 (세게 밀어도 너무 많이 넘어가지 않게 간격을 둔다)
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    let acc = 0;
    let last = 0;
    const onWheel = (e: WheelEvent) => {
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      e.preventDefault();
      acc += delta;
      const now = performance.now();
      if (Math.abs(acc) >= 40 && now - last > 70) {
        step(acc > 0 ? 1 : -1);
        acc = 0;
        last = now;
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // 화면 아무 데서나 ← → (글자 입력 중이 아닐 때)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // 글자 칸이나 다른 화면 요소에 있을 때는 건드리지 않는다 (상자·연도 탭·조사표 안은 OK)
      if (t && t !== document.body && !t.closest('.crate3d')) return;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') step(1);
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') step(-1);
      else if (e.key === 'Home') jump(0);
      else if (e.key === 'End') jump(booksRef.current.length - 1);
      else if (e.key === 'Enter' && stage.current?.contains(t)) open(booksRef.current[focusRef.current]);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // 끌기: 가로든 세로든 48px 마다 한 장. 끌었으면 그 뒤의 클릭은 무시
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);

  return (
    <div className={`crate3d${flat ? ' flat' : ''}`}>
      <div className="crate-main">
        <YearRail sections={sections} active={section} onJump={jump} />
        <div
          ref={stage}
          className="crate-stage"
          tabIndex={0}
          role="listbox"
          aria-label="Record crate — flip with arrow keys, Enter to open"
          aria-activedescendant={current ? `crate-rec-${current.id}` : undefined}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            drag.current = { x: e.clientX, y: e.clientY, moved: false };
            suppressClick.current = false;
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d) return;
            const dx = e.clientX - d.x;
            const dy = e.clientY - d.y;
            const dist = Math.abs(dx) > Math.abs(dy) ? -dx : dy;
            if (Math.abs(dist) >= 48) {
              step(dist > 0 ? 1 : -1);
              d.x = e.clientX;
              d.y = e.clientY;
              d.moved = true;
              suppressClick.current = true;
            }
          }}
          onPointerUp={() => (drag.current = null)}
          onPointerLeave={() => (drag.current = null)}
          onClickCapture={(e) => {
            if (suppressClick.current) {
              e.stopPropagation();
              suppressClick.current = false;
            }
          }}
        >
          <div className="crate-backdrop" aria-hidden="true" />
          {slots.map((slot) => {
            // 평평한 보기에서는 칸막이를 빼고 레코드끼리만 줄 세운다
            const pose = slotPose(flat ? (slot.kind === 'record' ? slot.index - focus : 99) : slot.at - focusAt, flat);
            const style = { transform: pose.transform, opacity: pose.visible ? pose.opacity : 0, zIndex: pose.zIndex, visibility: pose.visible ? undefined : ('hidden' as const) };
            if (slot.kind === 'divider') {
              const si = sections.findIndex((x) => x.first === slot.section.first);
              return (
                <div key={`div-${slot.section.year}-${slot.section.first}`} className={`crate-slot divider${pose.flipped ? ' flipped' : ''}`} style={style} aria-hidden={!pose.visible}>
                  <button
                    type="button"
                    className={`divider-tab${section?.first === slot.section.first ? ' active' : ''}`}
                    style={{ left: TAB_POS[si % TAB_POS.length] }}
                    tabIndex={-1}
                    onClick={() => jump(slot.section.first)}
                    title={`${slot.section.year} 첫 레코드로`}
                  >
                    <strong>{slot.section.year}</strong>
                    <span>{pad(slot.section.count, 2)} REC</span>
                  </button>
                  <div className="divider-card">
                    <span className="divider-year">{slot.section.year}</span>
                    <span className="divider-meta">INDEX / {pad(slot.section.count, 2)} RECORDS</span>
                  </div>
                </div>
              );
            }
            const b = slot.book;
            const no = numbers.get(b.id) ?? '···';
            return (
              <div
                key={b.id}
                id={`crate-rec-${b.id}`}
                role="option"
                aria-selected={pose.focused}
                aria-label={`${no} ${b.title}`}
                data-book={b.title}
                className={`crate-slot record${pose.focused ? ' focused' : ''}${pose.flipped ? ' flipped' : ''}`}
                style={style}
                onClick={() => (pose.focused ? open(b) : jump(slot.index))}
              >
                <Jacket book={b} no={no} lat={lats.get(b.id) ?? null} lock={pose.focused} />
                <span className="slot-spine" aria-hidden="true">
                  {no} / {b.title}
                </span>
              </div>
            );
          })}
          <div className="crate-lip" aria-hidden="true">
            <span>FAR / CRATE {section?.year ?? '----'}</span>
            <span>
              {pad(focus + 1)} / {pad(books.length)}
            </span>
          </div>
        </div>
      </div>

      {current && <Readout book={current} no={numbers.get(current.id) ?? '···'} lat={lats.get(current.id) ?? null} index={focus} total={books.length} onStep={step} onOpen={() => open(current)} />}
    </div>
  );
}

/** 상자 위 연도 인덱스: 칸막이와 같은 각진 탭. 누르면 그 해 첫 레코드로 */
function YearRail({ sections, active, onJump }: { sections: YearSection[]; active: YearSection | null; onJump: (i: number) => void }) {
  return (
    <div className="crate-years" role="group" aria-label="Jump to year">
      <span className="eyebrow">INDEX</span>
      {sections.map((s) => (
        <button key={`${s.year}-${s.first}`} type="button" className={`divider-tab rail${active === s ? ' active' : ''}`} aria-pressed={active === s} onClick={() => onJump(s.first)}>
          <strong>{s.year}</strong>
          <span>{pad(s.count, 2)}</span>
        </button>
      ))}
    </div>
  );
}

/** 오른쪽 HUD: 지금 들린 레코드의 조사표 + 넘기기·열기 */
function Readout({ book, no, lat, index, total, onStep, onOpen }: { book: BookSummary; no: string; lat: number | null; index: number; total: number; onStep: (n: number) => void; onOpen: () => void }) {
  const done = book.photoCount - book.pendingCount;
  const status = book.pendingCount > 0 ? `ANALYZING ${done}/${book.photoCount}` : book.failedCount > 0 ? `FAIL ${book.failedCount}` : book.photoCount ? 'ARCHIVED' : 'EMPTY';
  return (
    <aside className="crate-readout" aria-live="polite">
      <div className="readout-head">
        <span className="eyebrow">NOW PULLED / REC-{no}</span>
        <span className="readout-count">
          <strong>{pad(index + 1, 2)}</strong> / {pad(total, 2)}
        </span>
      </div>
      <h2 className="readout-title">{book.title}</h2>
      <div className="readout-rows">
        {(
          [
            ['DATE', book.visitYm ?? 'UNDATED'],
            ['DOMAIN', domainWord(book.category)],
            ['TRACKS', pad(book.photoCount, 2)],
            ['COORD', lat !== null ? latDms(lat) : 'NOT SET'],
            ['STATUS', status],
          ] as const
        ).map(([k, v]) => (
          <div className="meta-row" key={k}>
            <span className="meta-key">{k}</span>
            <span className={`meta-value${k === 'STATUS' && book.pendingCount > 0 ? ' signal' : ''}`}>{v}</span>
          </div>
        ))}
      </div>
      <div className="readout-progress" aria-hidden="true">
        <i style={{ width: `${book.photoCount ? (done / book.photoCount) * 100 : 0}%` }} />
      </div>
      <div className="readout-nav">
        <button type="button" className="action-btn" onClick={() => onStep(-1)} disabled={index === 0} aria-label="Previous record">
          ◀ PREV
        </button>
        <button type="button" className="action-btn" onClick={() => onStep(1)} disabled={index >= total - 1} aria-label="Next record">
          NEXT ▶
        </button>
      </div>
      <button type="button" className="action-btn primary readout-open" onClick={onOpen}>
        <span className="mini-cross" />
        OPEN RECORD ↗
      </button>
      <button type="button" className="action-btn tray-btn readout-open" onClick={() => void useTray.getState().addRecords([book.id])} disabled={book.photoCount === 0}>
        + 레코드 전체 담기
      </button>
      <p className="readout-hint">WHEEL · DRAG · ← → TO FLIP / ENTER TO OPEN</p>
    </aside>
  );
}
