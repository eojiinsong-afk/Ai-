import { useEffect, useRef, useState } from 'react';
import type { Photo } from '../lib/api';
import { pileLayout } from '../lib/pile';
import { play } from '../lib/sound';
import type { UploadItem } from '../lib/uploads';
import { TrackCard, UploadCard } from './PhotoCard';

/**
 * 폴더를 놓은 뒤 검토 화면의 '사진 더미' — 책상 위에 쏟아 놓은 인화지처럼 비뚤게 겹쳐 놓는다.
 * 마우스(오렌지 HUD 조준선)를 올리면 그 사진이 똑바로 서며 떠오르고, 레이저 스캔선이 위에서 아래로 훑는다.
 * 처음 펼칠 때 한 번, 더미 전체를 가로 레이저가 훑고 지나간다.
 * 자리는 파일 이름으로 정해져서, 올리는 중이던 사진이 다 올라가도 같은 자리에 남는다.
 */
export function PhotoPile({
  photos,
  uploads,
  recordDomain,
  paired,
  onSelect,
  quiet = false,
}: {
  photos: Photo[];
  uploads: UploadItem[];
  /** 프로젝트 분야 (여러 프로젝트가 섞이면 사진마다 묻는 함수) */
  recordDomain: string | null | ((p: Photo) => string | null);
  paired: Set<string>;
  onSelect: (id: string) => void;
  /** 폴더별로 여러 더미를 펼칠 때는 소리를 한 번만 */
  quiet?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // 더미를 펼칠 때 레이저가 한 번 훑는 소리
  useEffect(() => {
    if (quiet) return;
    const t = window.setTimeout(() => play('sweep'), 250);
    return () => window.clearTimeout(t);
  }, []);

  const keys = [...photos.map((p) => p.filename), ...uploads.map((u) => u.name)];
  const { items, height } = pileLayout(keys, width || 800);

  return (
    <div ref={box} className="photo-pile" style={{ height }} aria-label="Photo pile">
      {width > 0 && <span className="pile-sweep" aria-hidden="true" />}
      {width > 0 &&
        keys.map((key, i) => {
          const it = items[i]!;
          const photo = i < photos.length ? photos[i]! : null;
          const upload = photo ? null : uploads[i - photos.length]!;
          return (
            <div
              key={photo ? photo.id : `u-${upload!.id}`}
              className="pile-item"
              style={{ left: it.x, top: it.y, width: it.w, height: it.h, zIndex: it.z, ['--rot' as string]: `${it.rot}deg`, ['--delay' as string]: `${Math.min(i, 30) * 28}ms` }}
              data-key={key}
            >
              {photo ? <TrackCard photo={photo} index={i + 1} recordDomain={typeof recordDomain === 'function' ? recordDomain(photo) : recordDomain} paired={paired.has(photo.id)} onSelect={onSelect} /> : <UploadCard item={upload!} />}
              <i className="pile-scan" aria-hidden="true" />
            </div>
          );
        })}
    </div>
  );
}
