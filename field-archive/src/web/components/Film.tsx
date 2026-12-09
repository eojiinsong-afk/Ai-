import { useEffect, useRef } from 'react';
import { fileUrl, type Photo } from '../lib/api';
import type { UploadItem } from '../lib/uploads';

/** 필름 칸 이름: A1, A2 … */
export const frameName = (i: number) => `A${i + 1}`;

/** 얇은 철사 클립 (참고 3) */
export function PaperClip() {
  return (
    <svg className="clip" viewBox="0 0 22 58" aria-hidden="true">
      <path d="M14 20 V45 a3.5 3.5 0 0 1 -7 0 V10 a5.5 5.5 0 0 1 11 0 V47 a7.5 7.5 0 0 1 -15 0 V18" fill="none" stroke="#111111" strokeWidth="1.5" strokeLinecap="square" />
    </svg>
  );
}

/** 맨 종이 꼬리표 + 얇은 클립 — 타자기 글자로 청구기호 '540.시장-2612-01' */
export function ClipTag({ call, sub }: { call: string; sub?: string }) {
  return (
    <div className="clip-tag">
      <PaperClip />
      <span className="typed">{call}</span>
      {sub && <span className="tag-sub">{sub}</span>}
    </div>
  );
}

/**
 * 대표 사진 한 장 (격자 없음) + 위쪽에 클립으로 꽂은 꼬리표.
 * src 가 없으면 빈 칸.
 */
export function HeroPhoto({
  photo,
  call,
  sub,
  onClick,
  scanning = false,
  caption,
}: {
  photo: Pick<Photo, 'objectKey' | 'thumbKey' | 'title' | 'filename'> | null;
  call: string;
  sub?: string;
  onClick?: () => void;
  scanning?: boolean;
  caption?: string;
}) {
  return (
    <figure className={`hero${onClick ? ' link' : ''}${scanning ? ' scanning' : ''}`} onClick={onClick}>
      <ClipTag call={call} sub={sub} />
      <div className="hero-frame">
        {photo ? <img src={fileUrl(photo.objectKey)} alt={photo.title || photo.filename} loading="lazy" decoding="async" /> : <span className="hero-empty">도판 없음</span>}
        {scanning && <span className="scan-overlay" />}
      </div>
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}

/**
 * #141414 밀착 필름 띠 — 반듯한 칸 A1, A2 …
 * 칸을 누르면 그 도판을 보고(onPick), [대표로] 를 누르면 대표 사진으로 정한다(onCover).
 */
export function FilmStrip({
  photos,
  activeId,
  coverId,
  onPick,
  onCover,
  uploads = [],
  label,
}: {
  photos: readonly Photo[];
  activeId: string | null;
  coverId: string | null;
  onPick: (id: string) => void;
  onCover?: (id: string) => void;
  uploads?: readonly UploadItem[];
  label?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  // 고른 칸이 보이게 띠를 옆으로 민다
  useEffect(() => {
    // scrollIntoView 는 바깥 칸까지 세로로 밀어 버리므로 띠만 가로로 민다
    const strip = box.current;
    const el = strip?.querySelector<HTMLElement>('.frame.on');
    if (!strip || !el) return;
    const left = el.offsetLeft - strip.offsetLeft;
    if (left < strip.scrollLeft) strip.scrollTo({ left: left - 8, behavior: 'smooth' });
    else if (left + el.offsetWidth > strip.scrollLeft + strip.clientWidth) strip.scrollTo({ left: left + el.offsetWidth - strip.clientWidth + 8, behavior: 'smooth' });
  }, [activeId]);
  const active = photos.findIndex((p) => p.id === activeId);
  return (
    <div className="film">
      <div className="film-strip" ref={box} role="listbox" aria-label={label ?? '밀착 필름'}>
        {photos.map((p, i) => (
          <button
            key={p.id}
            type="button"
            role="option"
            aria-selected={p.id === activeId}
            className={`frame${p.id === activeId ? ' on' : ''}${p.id === coverId ? ' cover' : ''} st-${p.analysisStatus}`}
            onClick={() => onPick(p.id)}
            onDoubleClick={() => onCover?.(p.id)}
            title={`${frameName(i)} · ${p.plateCaption || p.title || p.filename}${onCover ? ' (두 번 누르면 대표 사진)' : ''}`}
          >
            <img src={fileUrl(p.thumbKey)} alt="" loading="lazy" decoding="async" />
            <span className="frame-no">{frameName(i)}</span>
            {p.id === coverId && <span className="frame-cover">대표</span>}
          </button>
        ))}
        {uploads.map((u, i) => (
          <div key={u.id} className="frame up">
            {u.previewUrl ? <img src={u.previewUrl} alt="" /> : <span className="frame-wait" />}
            <span className="frame-no">{frameName(photos.length + i)}</span>
            <span className="frame-cover">{u.status === 'error' ? '실패' : '…'}</span>
          </div>
        ))}
        {photos.length === 0 && uploads.length === 0 && <div className="film-empty">빈 필름 — 접수에서 사진을 넣어 주세요</div>}
      </div>
      {onCover && active >= 0 && (
        <div className="film-tools">
          <span>
            {frameName(active)} / {photos.length}
          </span>
          {photos[active]!.id === coverId ? (
            <span className="muted">대표 사진</span>
          ) : (
            <button type="button" className="text-btn" onClick={() => onCover(photos[active]!.id)}>
              대표 사진으로 지정
            </button>
          )}
        </div>
      )}
    </div>
  );
}
