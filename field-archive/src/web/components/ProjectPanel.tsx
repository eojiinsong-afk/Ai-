import { type BookSummary, fileUrl, type Photo } from '../lib/api';
import { estimatedPlace } from '../lib/place-name';
import { regionOf } from '../lib/map-cluster';
import { domainWord, pad, stamp } from '../lib/records';
import { go } from '../lib/router';
import { useUi } from '../lib/store';
import { useTray } from '../lib/tray-store';
import { BibCard } from './BibCard';

/** 사진들에서 많이 나온 태그 (프로젝트 성격 한눈에) */
export function topTags(photos: readonly Pick<Photo, 'tags'>[], max = 6): Array<[string, number]> {
  const count = new Map<string, number>();
  for (const p of photos) for (const t of p.tags) count.set(t, (count.get(t) ?? 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, max);
}

/**
 * 01 TABLE 오른쪽 패널 — 고른 사진이 속한 프로젝트(폴더) 정보와 관련 사진.
 * 아무것도 고르지 않았으면 테이블 현황과 시작 안내.
 */
export function ProjectPanel({
  book,
  no,
  photos,
  photoId,
  onFocus,
  onClose,
  totals,
  onPickFolder,
}: {
  book: BookSummary | null;
  no: string | null;
  photos: Photo[];
  photoId: string | null;
  onFocus: (photoId: string) => void;
  onClose: () => void;
  totals: { projects: number; photos: number; pending: number };
  onPickFolder: () => void;
}) {
  if (!book) {
    return (
      <div className="project-panel idle">
        <div className="panel-head">
          <span className="eyebrow">서고 현황</span>
          <span className="panel-id">STANDBY</span>
        </div>
        <div className="panel-stats">
          <div>
            <strong>{pad(totals.projects, 2)}</strong>
            <span>문헌철</span>
          </div>
          <div>
            <strong>{pad(totals.photos, 2)}</strong>
            <span>도판</span>
          </div>
          <div className={totals.pending ? 'hot' : ''}>
            <strong>{pad(totals.pending, 2)}</strong>
            <span>SCANNING</span>
          </div>
        </div>
        <ol className="panel-steps">
          <li>
            <b>01</b> 신규 접수: 답사 폴더(도판 + 음성·글 메모)를 끌어다 놓거나 [↓ AIRDROP 접수]를 누릅니다.
          </li>
          <li>
            <b>02</b> AI 가 도판을 한 장씩 읽고, 통합 분석으로 청구기호(540.분류-YYMM-번호)와 서지를 매깁니다.
          </li>
          <li>
            <b>03</b> 도판을 누르면 그 문헌철의 서지 카드가 여기에 뜹니다.
          </li>
        </ol>
        <button type="button" className="action-btn primary panel-drop" onClick={onPickFolder}>
          <span className="mini-cross" />
          폴더 접수
        </button>
      </div>
    );
  }

  const focus = photos.find((p) => p.id === photoId) ?? photos.find((p) => p.id === book.coverPhoto?.id) ?? photos[0] ?? null;
  const done = photos.filter((p) => p.analysisStatus === 'done').length;
  const gpsCount = photos.filter((p) => p.metadata.gps).length;
  const est = gpsCount ? null : estimatedPlace(book.locationAddress);
  const region = regionOf(book.locationAddress);
  const tags = topTags(photos);
  const openDossier = (id: string | null) => {
    if (id) useUi.getState().openPhoto(id);
    go({ name: 'book', id: book.id });
  };

  return (
    <div className="project-panel" aria-live="polite">
      <div className="panel-head">
        <span className="eyebrow">문헌철 / {book.callNumber ?? `PRJ-${no}`}</span>
        <button type="button" className="panel-close" onClick={onClose} aria-label="패널 닫기">
          ×
        </button>
      </div>
      <h2 className="panel-title">{book.title}</h2>
      {focus && (
        <figure className={`panel-focus${focus.analysisStatus === 'processing' ? ' scanning' : ''}`}>
          <button type="button" className="panel-focus-img vf" onClick={() => openDossier(focus.id)} title="도판 열기">
            <img src={fileUrl(focus.objectKey)} alt={focus.title || focus.filename} />
            <span className="bracket tl" />
            <span className="bracket tr" />
            <span className="bracket bl" />
            <span className="bracket br" />
            {focus.analysisStatus === 'processing' && <i className="table-scan" aria-hidden="true" />}
          </button>
          <figcaption>
            <strong>{focus.plateCaption || focus.title || (focus.analysisStatus === 'done' ? 'UNTITLED' : focus.filename)}</strong>
            <small>
              {stamp(focus.capturedAt) || focus.filename} · {focus.analysisStatus === 'done' ? 'SCANNED' : focus.analysisStatus === 'failed' ? 'FAILED' : 'SCANNING…'}
            </small>
            {[...focus.tags, ...focus.extraTags].length > 0 && (
              <span className="panel-chips">
                {[...focus.tags, ...focus.extraTags].slice(0, 6).map((t) => (
                  <i key={t}>{t}</i>
                ))}
              </span>
            )}
          </figcaption>
        </figure>
      )}
      <BibCard book={book} />
      <div className="panel-rows">
        <span className="meta-key">DATE</span>
        <span>{book.visitYm ?? 'UNDATED'}</span>
        <span className="meta-key">DOMAIN</span>
        <span>{domainWord(book.category)}</span>
        <span className="meta-key">도판</span>
        <span>
          {pad(photos.length, 2)} · SCANNED {pad(done, 2)}
          {book.failedCount ? ` · FAILED ${book.failedCount}` : ''}
        </span>
        <span className="meta-key">LOCATION</span>
        <span>{gpsCount ? `${region ?? 'GPS'} · 사진 GPS ${gpsCount}장` : est ? `≈ ${region ?? est.place} (이름 검색)` : '위치 없음 — 03 소재지 의 NO GPS 칸에서 이유 확인'}</span>
        {tags.length > 0 && (
          <>
            <span className="meta-key">TOP TAGS</span>
            <span className="panel-tags">{tags.map(([t, n]) => `${t} ${n}`).join(' · ')}</span>
          </>
        )}
      </div>
      <div className="panel-actions">
        <button type="button" className="action-btn primary" onClick={() => openDossier(focus?.id ?? null)}>
          <span className="mini-cross" />
          문헌철 열기 ↗
        </button>
        <button type="button" className="action-btn tray-btn" onClick={() => void useTray.getState().addRecords([book.id])} disabled={photos.length === 0}>
          + 열람·복사함
        </button>
      </div>
      <div className="panel-related-head">
        <span className="eyebrow">도판 목록</span>
        <span>{pad(photos.length, 2)}</span>
      </div>
      <div className="panel-related">
        {photos.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`${p.id === focus?.id ? 'active' : ''}${p.analysisStatus === 'processing' ? ' scanning' : ''}`}
            onClick={() => onFocus(p.id)}
            onDoubleClick={() => openDossier(p.id)}
            title={p.title || p.filename}
          >
            <img src={fileUrl(p.thumbKey)} alt="" loading="lazy" />
          </button>
        ))}
      </div>
    </div>
  );
}
