import { memo } from 'react';
import { fileUrl, type Photo } from '../lib/api';
import { extOf, failureInfo, shotTime } from '../lib/format';
import { useUi } from '../lib/store';
import type { UploadItem } from '../lib/uploads';
import { IconLink } from './Icons';
import { TagChips } from './TagChips';

interface Props {
  photo: Photo;
  bookLabel?: string;
  paired?: boolean;
}

/** 사진 카드: 썸네일 + 제목 + 다홍 태그 칩 + 분석 상태 */
export const PhotoCard = memo(function PhotoCard({ photo, bookLabel, paired }: Props) {
  const open = useUi((s) => s.openPhoto);
  const selected = useUi((s) => s.openPhotoId === photo.id);
  const st = photo.analysisStatus;
  const fail = st === 'failed' ? failureInfo(photo) : null;
  return (
    <button type="button" className={`pcard ${st}${selected ? ' selected' : ''}`} onClick={() => open(photo.id)} data-photo={photo.filename}>
      <div className="img">
        <img src={fileUrl(photo.thumbKey)} alt="" loading="lazy" decoding="async" />
        {st === 'pending' && <span className="state-pill">대기</span>}
        {st === 'processing' && (
          <span className="state-pill">
            <span className="spinner" style={{ width: 10, height: 10, borderWidth: 1.5 }} />
            분석 중
          </span>
        )}
        {fail && (
          <span className="state-pill failed" title={fail.hint}>
            실패 · {fail.label}
          </span>
        )}
        {photo.edited && st === 'done' && <span className="state-pill edited">고침</span>}
      </div>
      <div className="body">
        {bookLabel && <div className="book-label">{bookLabel}</div>}
        {st === 'done' || photo.title ? (
          <div className={`ptitle${photo.title ? '' : ' none'}`}>{photo.title || '(제목 없음)'}</div>
        ) : (
          <div style={{ display: 'grid', gap: 6, paddingTop: 2 }}>
            <div className="skeleton-line" style={{ width: '82%' }} />
            <div className="skeleton-line" style={{ width: '54%' }} />
          </div>
        )}
        {(photo.tags.length > 0 || photo.extraTags.length > 0) && <TagChips photoId={photo.id} tags={photo.tags} extra={photo.extraTags} max={5} />}
        <div className="pmeta">
          <span>{shotTime(photo.capturedAt) || photo.filename}</span>
          {paired && (
            <span className="pair" title="작품-캡션 짝">
              <IconLink /> 캡션
            </span>
          )}
        </div>
      </div>
    </button>
  );
});

/** 아직 올리는 중인 사진 카드 (HEIC 는 이름과 날짜만, JPG 는 미리보기) */
export function UploadCard({ item }: { item: UploadItem }) {
  return (
    <div className="pcard pending" data-upload={item.name}>
      <div className="img">
        {item.previewUrl ? (
          <img src={item.previewUrl} alt="" />
        ) : (
          <div className="ph">
            <div>
              <span className="ext">{extOf(item.name) || 'FILE'}</span>
              <div>변환 중…</div>
            </div>
          </div>
        )}
        <span className="state-pill">
          {item.status === 'uploading' && <span className="spinner" style={{ width: 10, height: 10, borderWidth: 1.5 }} />}
          {item.status === 'uploading' ? '올리는 중' : '올릴 차례'}
        </span>
      </div>
      <div className="body">
        <div className="ptitle none">{item.name}</div>
        <div className="pmeta">
          {item.capturedAt
            ? `${item.capturedAt.getMonth() + 1}월 ${item.capturedAt.getDate()}일 ${String(item.capturedAt.getHours()).padStart(2, '0')}:${String(item.capturedAt.getMinutes()).padStart(2, '0')}`
            : '촬영 날짜 읽는 중'}
        </div>
      </div>
    </div>
  );
}
