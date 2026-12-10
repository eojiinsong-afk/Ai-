/**
 * 18단계 랜딩 `/` — #FAFAF8 한 화면에 서류철 하나. 위아래 막대도, 바깥 글자도, 버튼도 없다.
 * 뒷판(색인 탭) · 비어져 나온 종이 · 앞판(바인더 구멍 · ARCHIVIST) 세 겹에, 뒤에는 면필름이 끼어 있다.
 * 마우스를 올리면 앞판이 살짝 들리고 종이·필름이 빠져나온다 — 늘 이동과 기울임만 써서 모양이 찌그러지지 않는다.
 * 서류철을 누르면 앞판에 [ARCHIVED] 도장이 쾅 찍히고 곧장 /archive (서고)로 간다. 사진을 놓으면 그 사진을 [추가] 열에 담은 채로 들어간다.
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
const OPEN_MS = 760;
const STAMP_DATE = new Date().toISOString().slice(0, 10).replaceAll('-', '.');

export function Landing() {
  const [opening, setOpening] = useState(false);
  const [over, setOver] = useState(false);
  const timer = useRef(0);

  /** 도장이 찍히는 모션을 보여 준 뒤 서고로 */
  const enter = () => {
    if (timer.current) return;
    setOpening(true);
    timer.current = window.setTimeout(() => goPage('archive'), OPEN_MS);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);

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

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setOver(false);
    try {
      const { entries, files } = entriesFromDataTransfer(e.dataTransfer);
      const groups = await groupDropped(entries, files);
      for (const f of groups.flatMap((g) => g.side ?? [])) {
        const t = await f.text();
        if (t.trim()) useIntake.getState().setMemo((m) => (m ? `${m}\n${t.trim()}` : t.trim()));
      }
      useIntake.getState().add(groups.flatMap((g) => g.files));
    } catch {
      /* 놓은 것을 못 읽어도 서고로는 간다 */
    }
    enter();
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
          <span className="lp-film-edge">ARCHIVIST 400 SAFETY FILM · 120</span>
          <div className="lp-film-grid">
            {FRAMES.map((f, i) => (
              <div key={f} className={`lp-frame fr${i % 6}`}>
                <i>{f}</i>
              </div>
            ))}
          </div>
          <span className="lp-film-edge">▸ 1 2 3 4 5 6 · 7 8 9 10 11 12</span>
        </div>

        <div
          className="lp-folder"
          role="link"
          tabIndex={0}
          aria-label="서고 열기"
          onClick={enter}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              enter();
            }
          }}
        >
          <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
            <filter id="lpInk" x="-5%" y="-5%" width="110%" height="110%">
              <feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="7" result="n" />
              <feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -2.2 1.9" result="m" />
              <feComposite in="SourceGraphic" in2="m" operator="in" />
            </filter>
          </svg>
          {/* ① 뒷판 #C6C6C2 — 왼쪽 위 계단 탭(폭 50%·높이 26px, 오른쪽이 45°로 내려옴). 좌표는 680×460 도면 기준 */}
          <svg className="lp-back" viewBox="0 -26 680 486" preserveAspectRatio="none" aria-hidden="true">
            <path d="M0 460V-22Q0 -26 4 -26H314L340 0H680V460Z" fill="#C6C6C2" stroke="#A8A8A3" strokeWidth="1.1" vectorEffect="non-scaling-stroke" strokeLinejoin="miter" />
            <path d="M6 -25H313.5L339 0" fill="none" stroke="#FFFFFF" strokeOpacity=".45" strokeWidth="1" vectorEffect="non-scaling-stroke" />
          </svg>
          {/* ② 사이에 낀 종이 두 장 (폭 94%, 4px씩 어긋남) */}
          <i className="lp-paper p1" aria-hidden="true" />
          <i className="lp-paper p2" aria-hidden="true" />
          {/* ③ 앞표지 #D8D8D5 — 오른쪽 위 계단 탭(폭 46%·높이 28px, 왼쪽이 45°로 올라감) + 아래 모서리 작은 홈 두 개 */}
          <div className="lp-front">
            <svg className="lp-front-svg" viewBox="0 -12 680 472" preserveAspectRatio="none" aria-hidden="true">
              <defs>
                <linearGradient id="lpFront" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="#DDDDDA" />
                  <stop offset=".45" stopColor="#D8D8D5" />
                  <stop offset="1" stopColor="#D2D2CF" />
                </linearGradient>
                <clipPath id="lpFrontClip">
                  <path d="M0 457V16H367.2L395.2 -12H676Q680 -12 680 -8V457H666V460H14V457Z" />
                </clipPath>
                <filter id="lpGrain" x="0" y="0" width="100%" height="100%">
                  <feTurbulence type="fractalNoise" baseFrequency=".8" numOctaves="2" seed="4" stitchTiles="stitch" />
                  <feColorMatrix values="0 0 0 0 .32  0 0 0 0 .32  0 0 0 0 .30  0 0 0 .17 0" />
                </filter>
              </defs>
              <path d="M0 457V16H367.2L395.2 -12H676Q680 -12 680 -8V457H666V460H14V457Z" fill="url(#lpFront)" />
              <rect x="0" y="-12" width="680" height="472" filter="url(#lpGrain)" clipPath="url(#lpFrontClip)" opacity=".55" style={{ mixBlendMode: 'multiply' }} />
              <path d="M1 456V17H367.6L395.6 -11H676" fill="none" stroke="#FFFFFF" strokeOpacity=".6" strokeWidth="1" vectorEffect="non-scaling-stroke" />
              <path d="M0 457V16H367.2L395.2 -12H676Q680 -12 680 -8V457H666V460H14V457Z" fill="none" stroke="#ABABA7" strokeWidth="1.1" vectorEffect="non-scaling-stroke" strokeLinejoin="miter" />
            </svg>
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
            <div className="lp-seal" aria-hidden="true">
              <b>ARCHIVED</b>
              <i>{STAMP_DATE}</i>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
