import { useEffect } from 'react';
import { useUi } from '../lib/store';
import { ClassStamp } from './Catalog';
import { ScanCompleteBanner } from './ScanMonitor';

export function Toasts() {
  const toasts = useUi((s) => s.toasts);
  return (
    // 모든 알림(스캔 완료 · 신규 분류 등재 · 일반 알림)을 왼쪽 아래 한 줄기로 쌓는다 — 패널·버튼을 가리지 않게
    <div className="toasts" role="status" aria-live="polite">
      <ScanCompleteBanner />
      <ClassStamp />
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          {t.text}
        </div>
      ))}
    </div>
  );
}

/** 확인 창 (Esc = 취소) */
export function ConfirmModal() {
  const c = useUi((s) => s.confirm);
  const close = useUi((s) => s.closeConfirm);
  useEffect(() => {
    if (!c) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [c, close]);
  if (!c) return null;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close(null)}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={c.title}>
        <h3>{c.title}</h3>
        {c.body && <p>{c.body}</p>}
        <div className="row">
          {c.actions.map((a, i) => (
            <button
              key={a.value}
              type="button"
              className={`btn ${a.kind ?? ''}`}
              autoFocus={i === c.actions.length - 1}
              onClick={() => close(a.value)}
            >
              {a.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function DropOverlay({ label, sub }: { label: string; sub: string }) {
  return (
    <div className="drop-overlay">
      <div className="box">
        <b>{label}</b>
        <span>{sub}</span>
      </div>
    </div>
  );
}
