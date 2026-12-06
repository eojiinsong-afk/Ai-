import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { api, fileUrl } from '../lib/api';
import { pad } from '../lib/records';
import { focusBoxes, SCAN_STEPS, summaryText } from '../lib/scan-session';
import { useScan } from '../lib/scan-store';
import { useUi } from '../lib/store';

/**
 * LIVE SCAN 모니터 — 분석이 도는 동안 옆 패널 맨 위에 '지금 스캔 중인 사진'을 크게 띄운다.
 * 초점 상자·십자선·스캔선이 사진 위를 움직이고, 아래 기록 줄에 단계가 흘러간다.
 * 상자 자리는 실제로 물체를 찾은 위치가 아니라 시각 효과다 (사진마다 같은 자리).
 * 사진 한 장이 끝나면 AI 가 붙인 태그가 상자 이름표에 잠깐 박힌다.
 */
export function ScanMonitor({ onFollow }: { onFollow?: (bookId: string, photoId: string) => void }) {
  const analyzing = useUi((s) => s.analyzing);
  const session = useScan((s) => s.session);
  const lastDone = useScan((s) => s.lastDone);
  const follow = useScan((s) => s.follow);
  const setFollow = useScan((s) => s.setFollow);
  const photoId = analyzing?.photoId ?? null;
  const { data } = useQuery({ queryKey: ['photo', photoId], queryFn: () => api.photo(photoId!), enabled: !!photoId });
  const photo = data?.photo.id === photoId ? data.photo : null;

  // 따라가기: 스캔 중인 사진의 프로젝트를 옆 패널에 연다
  useEffect(() => {
    if (follow && photo && onFollow) onFollow(photo.bookId, photo.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [follow, photo?.id]);

  // 단계 이름이 돌아가며 바뀐다 (0.6초마다)
  const [beat, setBeat] = useState(0);
  useEffect(() => {
    if (!photoId) return;
    setBeat(0);
    const t = window.setInterval(() => setBeat((b) => b + 1), 600);
    return () => window.clearInterval(t);
  }, [photoId]);

  const boxes = useMemo(() => (photoId ? focusBoxes(photoId, 4) : []), [photoId]);
  if (!analyzing) return null;

  const at = session ? session.done + session.failed + 1 : 1;
  const total = session ? Math.max(session.total, at) : Math.max(1, analyzing.remaining);
  const recent = lastDone && Date.now() - lastDone.at < 8000 ? lastDone : null;
  const log = Array.from({ length: 4 }, (_, i) => beat - 3 + i)
    .filter((b) => b >= 0)
    .map((b) => ({ b, word: SCAN_STEPS[b % SCAN_STEPS.length]! }));

  return (
    <section className="scan-monitor" aria-label="LIVE SCAN" aria-live="off">
      <header className="scan-monitor-head">
        <span className="live-chip">
          <i /> LIVE SCAN
        </span>
        <span className="scan-count">
          {pad(at, 2)} <small>/ {pad(total, 2)}</small>
        </span>
        <button type="button" className={`scan-follow${follow ? ' on' : ''}`} aria-pressed={follow} onClick={() => setFollow(!follow)} title="분석 중인 사진의 프로젝트를 옆 패널에 자동으로 엽니다">
          FOLLOW {follow ? 'ON' : 'OFF'}
        </button>
      </header>
      <div className="scan-stage">
        {photo ? <img key={photo.id} src={fileUrl(photo.objectKey)} alt={photo.filename} /> : <div className="scan-stage-wait">ACQUIRING…</div>}
        <span className="scan-grid" aria-hidden="true" />
        {boxes.map((b, i) => (
          <span
            key={`${photoId}-${i}`}
            className={`scan-box${beat % boxes.length === i ? ' hot' : ''}`}
            style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%`, animationDelay: `${b.delay}s` }}
            aria-hidden="true"
          >
            <b>
              {SCAN_STEPS[(beat + i * 3) % SCAN_STEPS.length]} {pad(((beat * 7 + i * 13) % 90) + 10, 2)}%
            </b>
          </span>
        ))}
        <i className="scan-cross-h" aria-hidden="true" />
        <i className="scan-cross-v" aria-hidden="true" />
        <i className="scan-sweep" aria-hidden="true" />
        <span className="scan-corner tl" />
        <span className="scan-corner tr" />
        <span className="scan-corner bl" />
        <span className="scan-corner br" />
        <span className="scan-readout">
          SCN / {analyzing.filename} · {photo ? `${photo.metadata.originalWidth ?? photo.width}×${photo.metadata.originalHeight ?? photo.height}` : '····'}
        </span>
      </div>
      <ol className="scan-log" aria-hidden="true">
        {log.map(({ b, word }, i) => (
          <li key={b} className={i === log.length - 1 ? 'now' : ''}>
            <span>▸ {word}</span>
            <span>{i === log.length - 1 ? 'SCANNING…' : 'OK'}</span>
          </li>
        ))}
      </ol>
      {recent && (
        <div className="scan-last" title={recent.title}>
          <span className="scan-last-key">LOCKED</span>
          <strong>{recent.title || 'UNTITLED'}</strong>
          <span className="scan-last-tags">{recent.tags.map((t) => `#${t}`).join(' ')}</span>
        </div>
      )}
    </section>
  );
}

/** 모든 스캔이 끝나면 화면 위쪽에 크게 뜨는 완료 배너 (9초 뒤 저절로 닫힘) */
export function ScanCompleteBanner() {
  const banner = useScan((s) => s.banner);
  const dismiss = useScan((s) => s.dismiss);
  useEffect(() => {
    if (!banner) return;
    const t = window.setTimeout(dismiss, 9000);
    return () => window.clearTimeout(t);
  }, [banner, dismiss]);
  if (!banner) return null;
  const text = summaryText(banner);
  return (
    <div key={banner.at} className={`scan-banner${banner.failed ? ' warn' : ''}`} role="status" aria-live="assertive">
      <span className="scan-banner-mark" aria-hidden="true">
        ✓
      </span>
      <div className="scan-banner-copy">
        <strong>{text.title}</strong>
        <span>{text.sub}</span>
      </div>
      <button type="button" onClick={dismiss} aria-label="알림 닫기">
        ×
      </button>
      <i className="scan-banner-timer" aria-hidden="true" />
    </div>
  );
}
