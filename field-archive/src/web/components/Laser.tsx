import { useEffect, useRef } from 'react';
import { create } from 'zustand';

const KEY = 'far.laser';

/** LASER ON/OFF — 고른 값을 브라우저에 기억 (처음엔 ON) */
export const useLaser = create<{ on: boolean; toggle: () => void }>((set, get) => ({
  on: (() => {
    try {
      return localStorage.getItem(KEY) !== 'off';
    } catch {
      return true;
    }
  })(),
  toggle: () => {
    const on = !get().on;
    try {
      localStorage.setItem(KEY, on ? 'on' : 'off');
    } catch {
      /* 저장 못 해도 이번 화면에서는 바뀐다 */
    }
    set({ on });
  },
}));

/** 락온 대상: 사진 카드·레코드 재킷만 (작은 버튼·탭은 기본 조준선 그대로) */
const LOCK_SELECTOR = '[data-lock]';
/** 글자 입력칸 위에서는 레이저를 숨기고 평소 I자 커서만 */
const TYPING_SELECTOR = 'input:not([type="file"]):not([type="button"]), textarea, select, [contenteditable="true"]';

const fmt = (n: number) => String(Math.max(0, Math.round(n))).padStart(4, '0');

/**
 * HUD 조준선 — 시안의 다홍 십자선 + 2단 잔상에 더해
 *  · 화면 끝까지 뻗는 아주 옅은 1px 가로·세로 레이저선
 *  · 아주 옅은 X / Y 좌표 글씨
 *  · 사진 카드·레코드 재킷 위에서는 브래킷이 카드 테두리에 착 붙는 락온 (+ 짧은 이름표)
 * 모두 pointer-events:none 이라 클릭·끌어다 놓기를 막지 않는다.
 * 터치 기기에서는 CSS 가, '동작 줄이기' 설정에서는 여기서 그리지 않는다.
 */
export function LaserCursor() {
  const on = useLaser((s) => s.on);
  const cursor = useRef<HTMLDivElement>(null);
  const t1 = useRef<HTMLDivElement>(null);
  const t2 = useRef<HTMLDivElement>(null);
  const hline = useRef<HTMLDivElement>(null);
  const vline = useRef<HTMLDivElement>(null);
  const coord = useRef<HTMLDivElement>(null);
  const lock = useRef<HTMLDivElement>(null);
  const lockLabel = useRef<HTMLSpanElement>(null);
  const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  useEffect(() => {
    document.body.classList.toggle('laser-on', on && !reduced);
    document.body.classList.toggle('laser-off', !on || !!reduced);
  }, [on, reduced]);

  useEffect(() => {
    if (!on || reduced) return;
    const p = { x: -100, y: -100, tx: -100, ty: -100, x1: -100, y1: -100, x2: -100, y2: -100, visible: false, typing: false };
    // 락온 상자 (지금 크기·위치, 목표 요소)
    const box = { x: 0, y: 0, w: 22, h: 22, a: 0 };
    let target: Element | null = null;
    let lastCoord = '';

    const move = (e: PointerEvent) => {
      p.tx = e.clientX;
      p.ty = e.clientY;
      if (!p.visible) {
        // 처음 들어올 때 화면 구석에서 날아오지 않게
        p.x = p.x1 = p.x2 = p.tx;
        p.y = p.y1 = p.y2 = p.ty;
        box.x = p.tx - 11;
        box.y = p.ty - 11;
      }
      p.visible = true;
      const el = e.target instanceof Element ? e.target : null;
      p.typing = !!el?.closest(TYPING_SELECTOR);
      const next = p.typing ? null : (el?.closest(LOCK_SELECTOR) ?? null);
      if (next !== target) {
        target = next;
        if (lockLabel.current) lockLabel.current.textContent = target?.getAttribute('data-lock-label') ?? '';
      }
    };
    const leave = () => {
      p.visible = false;
      target = null;
    };
    window.addEventListener('pointermove', move, { passive: true });
    document.documentElement.addEventListener('pointerleave', leave);

    let raf = 0;
    const frame = () => {
      p.x += (p.tx - p.x) * 0.42;
      p.y += (p.ty - p.y) * 0.42;
      p.x1 += (p.x - p.x1) * 0.3;
      p.y1 += (p.y - p.y1) * 0.3;
      p.x2 += (p.x1 - p.x2) * 0.24;
      p.y2 += (p.y1 - p.y2) * 0.24;
      const show = p.visible && !p.typing;
      const op = show ? '' : '0';
      for (const [el, x, y] of [
        [cursor.current, p.x, p.y],
        [t1.current, p.x1, p.y1],
        [t2.current, p.x2, p.y2],
      ] as const) {
        if (!el) continue;
        el.style.transform = `translate3d(${x}px,${y}px,0)`;
        el.style.opacity = op;
      }
      if (hline.current) {
        hline.current.style.transform = `translate3d(0,${p.y}px,0)`;
        hline.current.style.opacity = op;
      }
      if (vline.current) {
        vline.current.style.transform = `translate3d(${p.x}px,0,0)`;
        vline.current.style.opacity = op;
      }
      if (coord.current) {
        const txt = `X ${fmt(p.tx)} · Y ${fmt(p.ty)}`;
        if (txt !== lastCoord) {
          coord.current.textContent = txt;
          lastCoord = txt;
        }
        coord.current.style.transform = `translate3d(${p.x + 16}px,${p.y + 14}px,0)`;
        coord.current.style.opacity = op;
      }

      // 락온: 목표 카드의 테두리로 착 붙고, 목표가 없으면 조준점으로 오그라들며 사라진다
      const r = target?.isConnected ? target.getBoundingClientRect() : null;
      const goal = r ? { x: r.left, y: r.top, w: r.width, h: r.height, a: 1 } : { x: p.x - 11, y: p.y - 11, w: 22, h: 22, a: 0 };
      const k = r ? 0.32 : 0.4;
      box.x += (goal.x - box.x) * k;
      box.y += (goal.y - box.y) * k;
      box.w += (goal.w - box.w) * k;
      box.h += (goal.h - box.h) * k;
      box.a += ((show ? goal.a : 0) - box.a) * 0.25;
      if (lock.current) {
        lock.current.style.transform = `translate3d(${box.x}px,${box.y}px,0)`;
        lock.current.style.width = `${box.w}px`;
        lock.current.style.height = `${box.h}px`;
        lock.current.style.opacity = box.a < 0.02 ? '0' : box.a.toFixed(3);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', move);
      document.documentElement.removeEventListener('pointerleave', leave);
    };
  }, [on, reduced]);

  if (!on || reduced) return null;
  return (
    <>
      <div className="laser-line h" ref={hline} aria-hidden="true" />
      <div className="laser-line v" ref={vline} aria-hidden="true" />
      <div className="laser-lock" ref={lock} aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
        <span className="laser-lock-label" ref={lockLabel} />
      </div>
      <div className="laser-coord" ref={coord} aria-hidden="true" />
      <div className="laser-trail t2" ref={t2} aria-hidden="true" />
      <div className="laser-trail" ref={t1} aria-hidden="true" />
      <div className="laser-cursor" ref={cursor} aria-hidden="true">
        <b />
      </div>
    </>
  );
}
