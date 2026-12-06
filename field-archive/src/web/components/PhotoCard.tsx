import { memo } from 'react';
import { fileUrl, type Photo } from '../lib/api';
import { extOf, failureInfo, shotTime } from '../lib/format';
import { kindLabel, pad, trackStatus } from '../lib/records';
import { useUi } from '../lib/store';
import { useTray } from '../lib/tray-store';
import type { UploadItem } from '../lib/uploads';

interface Props {
  photo: Photo;
  /** 격자 안 순번 (001, 002 …) */
  index: number;
  /** 사진 분야가 아직 없을 때 쓸 레코드 분야 */
  recordDomain?: string | null;
  /** 모든 트랙 화면에서 어느 레코드 사진인지 */
  recordLabel?: string;
  paired?: boolean;
  onSelect: (id: string) => void;
}

const Brackets = () => (
  <>
    <span className="bracket tl" />
    <span className="bracket tr" />
    <span className="bracket bl" />
    <span className="bracket br" />
  </>
);

/** 트랙 카드 (시안의 photo-card): 사진 + 모서리 브래킷 + 번호·분야 + 분석 중이면 타겟 상자·스캔선·AI ANALYZING */
export const TrackCard = memo(function TrackCard({ photo, index, recordDomain, recordLabel, paired, onSelect }: Props) {
  const selected = useUi((s) => s.openPhotoId === photo.id);
  const fresh = useUi((s) => photo.id in s.justDone);
  const inTray = useTray((s) => s.entries.some((e) => e.id === photo.id));
  const st = photo.analysisStatus;
  const fail = st === 'failed' ? failureInfo(photo) : null;
  const tags = [...photo.tags, ...photo.extraTags];
  const sub = [recordLabel, tags.length ? tags.slice(0, 4).join(' · ') : shotTime(photo.capturedAt) || photo.filename].filter(Boolean).join(' / ');
  return (
    <article
      className={`photo-card ${st}${selected ? ' selected' : ''}${fresh ? ' fresh' : ''}${inTray ? ' in-tray' : ''}`}
      tabIndex={0}
      role="button"
      aria-label={`Inspect ${photo.title || photo.filename}`}
      aria-pressed={selected}
      data-photo={photo.filename}
      data-lock=""
      data-lock-label={`SCAN / SCN-${pad(index)}${tags[0] ? ` / ${tags[0]}` : ''}`}
      onClick={() => onSelect(photo.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(photo.id);
        }
      }}
    >
      <img src={fileUrl(photo.thumbKey)} alt={photo.title || photo.filename} loading="lazy" decoding="async" />
      <Brackets />
      <span className="photo-no">{pad(index)}</span>
      <span className="photo-kind">{kindLabel(photo.domain ?? recordDomain)}</span>
      <button
        type="button"
        className="tray-toggle"
        aria-pressed={inTray}
        aria-label={inTray ? '트레이에서 빼기' : '트레이에 담기'}
        title={inTray ? '트레이에서 빼기' : '트레이에 담기'}
        onClick={(e) => {
          e.stopPropagation();
          useTray.getState().toggle(photo);
        }}
        onKeyDown={(e) => e.stopPropagation()}
      >
        {inTray ? '✓' : '+'}
      </button>
      {st === 'processing' && (
        <>
          <span className="target-box" />
          <span className="target-label">OBJECT / {pad(index, 2)}</span>
          <span className="scan-overlay" />
          <span className="analysis-stamp">
            <i />
            AI ANALYZING
          </span>
        </>
      )}
      {st === 'pending' && (
        <span className="analysis-stamp queued">
          <i />
          QUEUED
        </span>
      )}
      {fail && (
        <span className="analysis-stamp" title={fail.hint}>
          FAIL / {fail.label}
        </span>
      )}
      <div className="photo-caption">
        <div>
          <strong>{photo.title || (st === 'done' ? 'UNTITLED' : photo.filename)}</strong>
          <small>
            {paired && <span className="pair-mark">⛓ CAPTION / </span>}
            {sub}
          </small>
        </div>
        <span className="photo-status">{trackStatus(photo)}</span>
      </div>
    </article>
  );
});

/** 아직 올리는 중인 사진 (JPG 는 미리보기, HEIC 는 맥이 바꿔 줄 때까지 이름과 날짜) */
export function UploadCard({ item }: { item: UploadItem }) {
  const t = item.capturedAt;
  return (
    <article className="photo-card pending upload" data-upload={item.name}>
      {item.previewUrl ? (
        <img src={item.previewUrl} alt="" />
      ) : (
        <div className="photo-ph">
          <span>{extOf(item.name) || 'FILE'}</span>
          CONVERTING…
        </div>
      )}
      <Brackets />
      <span className="photo-no">···</span>
      <span className="analysis-stamp queued">
        <i />
        {item.status === 'uploading' ? 'UPLOADING' : 'WAITING'}
      </span>
      <div className="photo-caption">
        <div>
          <strong>{item.name}</strong>
          <small>{t ? `${t.getFullYear()}.${pad(t.getMonth() + 1, 2)}.${pad(t.getDate(), 2)} / ${pad(t.getHours(), 2)}:${pad(t.getMinutes(), 2)}` : 'READING EXIF…'}</small>
        </div>
        <span className="photo-status">INTAKE</span>
      </div>
    </article>
  );
}
