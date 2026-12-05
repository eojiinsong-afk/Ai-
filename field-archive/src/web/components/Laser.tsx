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

/**
 * 다홍 십자선 + 2단 잔상 (시안 그대로).
 * 클릭을 막지 않도록 pointer-events:none, 터치 기기에서는 CSS 가 숨긴다.
 * 동작 줄이기 설정을 켠 맥에서는 그리지 않는다.
 */
export function LaserCursor() {
  const on = useLaser((s) => s.on);
  const cursor = useRef<HTMLDivElement>(null);
  const t1 = useRef<HTMLDivElement>(null);
  const t2 = useRef<HTMLDivElement>(null);
  const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  useEffect(() => {
    document.body.classList.toggle('laser-on', on && !reduced);
    document.body.classList.toggle('laser-off', !on || !!reduced);
  }, [on, reduced]);

  useEffect(() => {
    if (!on || reduced) return;
    const p = { x: -100, y: -100, tx: -100, ty: -100, x1: -100, y1: -100, x2: -100, y2: -100, visible: false };
    const move = (e: PointerEvent) => {
      p.tx = e.clientX;
      p.ty = e.clientY;
      if (!p.visible) {
        // 처음 들어올 때 화면 구석에서 날아오지 않게
        p.x = p.x1 = p.x2 = p.tx;
        p.y = p.y1 = p.y2 = p.ty;
      }
      p.visible = true;
    };
    const leave = () => (p.visible = false);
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
      const op = p.visible ? '' : '0';
      for (const [el, x, y] of [
        [cursor.current, p.x, p.y],
        [t1.current, p.x1, p.y1],
        [t2.current, p.x2, p.y2],
      ] as const) {
        if (!el) continue;
        el.style.transform = `translate3d(${x}px,${y}px,0)`;
        el.style.opacity = op;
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
      <div className="laser-trail t2" ref={t2} aria-hidden="true" />
      <div className="laser-trail" ref={t1} aria-hidden="true" />
      <div className="laser-cursor" ref={cursor} aria-hidden="true">
        <b />
      </div>
    </>
  );
}
