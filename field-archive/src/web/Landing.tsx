/**
 * 18단계 랜딩 `/` — #FAFAF8 한 화면에 서류철 하나. 위아래 막대도, 바깥 글자도 없이 오른쪽 아래 작은 링크 하나뿐.
 * 서류철 뒤에는 면필름 한 장이 끼워져 있고, 마우스를 올리면 더 빠져나온다.
 * 서류철을 누르거나 사진을 놓으면 열리면서 /archive 의 [추가] 열로 사진이 넘어간다.
 */
import { useEffect, useRef, useState } from 'react';
import { entriesFromDataTransfer } from './lib/drop-dom';
import { groupDropped } from './lib/folder-drop';
import { useIntake } from './lib/intake-store';
import { goPage } from './lib/page';
import './styles/landing.css';

/** ARCHIVIST — 잡지 오려 붙이기: 글자마다 다른 서체, 다른 종이 색 */
const LETTERS = [
  { ch: 'A', bg: '#2B415C', fg: '#F1ECDD', font: '"Didot","Bodoni 72","Playfair Display",serif', w: 700, rot: -4, dy: -2 },
  { ch: 'R', bg: '#C8372D', fg: '#F6EFE0', font: '"Rockwell","Roboto Slab","Courier New",serif', w: 800, rot: 3, dy: 3 },
  { ch: 'C', bg: '#E6C229', fg: '#1C1C1B', font: '"Futura","Avenir Next","Century Gothic",sans-serif', w: 700, rot: -2, dy: -4 },
  { ch: 'H', bg: '#E5DEC9', fg: '#1C1C1B', font: '"Baskerville","Libre Baskerville",Georgia,serif', w: 700, rot: 4, dy: 2 },
  { ch: 'I', bg: '#2B9BB5', fg: '#FAFAF8', font: '"Gill Sans","Helvetica Neue",Arial,sans-serif', w: 800, rot: -3, dy: -1 },
  { ch: 'V', bg: '#E3C575', fg: '#2B2A26', font: '"Bodoni 72","Bodoni MT","Didot",serif', w: 900, rot: 2, dy: 4 },
  { ch: 'I', bg: '#699A73', fg: '#F4F1E6', font: '"American Typewriter","Courier New",serif', w: 700, rot: -5, dy: -3 },
  { ch: 'S', bg: '#E05A3C', fg: '#FAF4E8', font: 'Georgia,"Times New Roman",serif', w: 700, rot: 3, dy: 1 },
  { ch: 'T', bg: '#1C1C1B', fg: '#E9E4D4', font: '"Impact","Arial Narrow Bold","Haettenschweiler",sans-serif', w: 400, rot: -2, dy: 3 },
] as const;

const FRAMES = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'B1', 'B2', 'B3', 'B4', 'B5', 'B6'];
const OPEN_MS = 320;

export function Landing() {
  const input = useRef<HTMLInputElement>(null);
  const [opening, setOpening] = useState(false);
  const [over, setOver] = useState(false);
  const since = useRef(0);

  /** 열리는 모션(320ms)을 다 보여 준 뒤 작업대로 */
  const enter = () => {
    const wait = Math.max(0, OPEN_MS - (Date.now() - since.current));
    window.setTimeout(() => goPage('archive'), wait);
  };
  const begin = () => {
    since.current = Date.now();
    setOpening(true);
  };

  // 파일 창에서 [취소] 하면 서류철을 다시 닫는다
  useEffect(() => {
    const el = input.current;
    const onCancel = () => setOpening(false);
    el?.addEventListener('cancel', onCancel);
    return () => el?.removeEventListener('cancel', onCancel);
  }, []);

  // 서류철 밖에 놓아도 브라우저가 사진을 열어 버리지 않게
  useEffect(() => {
    const stop = (e: DragEvent) => e.preventDefault();
    window.addEventListener('dragover', stop);
    window.addEventListener('drop', stop);
    return () => {
      window.removeEventListener('dragover', stop);
      window.removeEventListener('drop', stop);
    };
  }, []);

  const take = (files: File[]) => {
    const n = useIntake.getState().add(files);
    if (n) enter();
    else setOpening(false);
  };

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setOver(false);
    begin();
    try {
      const { entries, files } = entriesFromDataTransfer(e.dataTransfer);
      const groups = await groupDropped(entries, files);
      for (const f of groups.flatMap((g) => g.side ?? [])) {
        const t = await f.text();
        if (t.trim()) useIntake.getState().setMemo((m) => (m ? `${m}\n${t.trim()}` : t.trim()));
      }
      take(groups.flatMap((g) => g.files));
    } catch {
      setOpening(false);
    }
  };

  const pick = () => {
    begin();
    input.current?.click();
  };

  return (
    <div className="lp">
      <div
        className={`lp-stage${opening ? ' opening' : ''}${over ? ' over' : ''}`}
        onDragEnter={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          setOver(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
        }}
        onDrop={(e) => void onDrop(e)}
      >
        {/* 면필름: 서류철 뒤, 오른쪽·아래 끝만 삐져나온다 */}
        <div className="lp-film" aria-hidden="true">
          <span className="lp-film-edge top">ARCHIVIST 400 SAFETY FILM · 120</span>
          <div className="lp-film-grid">
            {FRAMES.map((f, i) => (
              <div key={f} className={`lp-frame fr${i % 6}`}>
                <i>{f}</i>
              </div>
            ))}
          </div>
          <span className="lp-film-edge bottom">▸ 1 2 3 4 5 6 · 7 8 9 10 11 12</span>
        </div>

        <div
          className="lp-cover"
          role="button"
          tabIndex={0}
          aria-label="사진 놓기 — 서류철 열기"
          onClick={pick}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              pick();
            }
          }}
        >
          <div className="lp-tab">
            <span className="lp-stamp">+ INTAKE</span>
          </div>
          <div className="lp-holes" aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
          <h1 className="lp-word" aria-label="ARCHIVIST">
            {LETTERS.map((l, i) => (
              <span
                key={i}
                aria-hidden="true"
                style={{ background: l.bg, color: l.fg, fontFamily: l.font, fontWeight: l.w, transform: `translateY(${l.dy}%) rotate(${l.rot}deg)` }}
              >
                {l.ch}
              </span>
            ))}
          </h1>
        </div>
        <input
          ref={input}
          className="lp-input"
          type="file"
          accept="image/*"
          multiple
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            const list = Array.from(e.target.files ?? []);
            e.target.value = '';
            if (list.length) take(list);
            else setOpening(false);
          }}
        />
      </div>
      <a
        className="lp-link"
        href="/archive"
        onClick={(e) => {
          e.preventDefault();
          goPage('archive');
        }}
      >
        [서고 바로가기 →]
      </a>
    </div>
  );
}
