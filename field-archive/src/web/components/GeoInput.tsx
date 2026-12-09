import { useEffect, useState } from 'react';
import { parseCoordText, type LatLng } from '../../server/geo/places';

const fmt = (ll: LatLng | null) => (ll ? `${ll.lat.toFixed(6)}, ${ll.lng.toFixed(6)}` : '');

/**
 * 좌표 직접 입력 — "위도, 경도" (예: 37.570100, 126.999200). 순서가 바뀌어도 한국 범위로 바로잡는다.
 * 저장하면 지도에 바로 찍힌다. [내 위치] 는 브라우저 위치를 한 번 읽어 채운다.
 */
export function GeoInput({
  value,
  onSave,
  onClear,
  saveLabel = '좌표 저장',
  live = false,
  onMapPick,
}: {
  value: LatLng | null;
  onSave: (ll: LatLng) => void | Promise<void>;
  onClear?: () => void | Promise<void>;
  saveLabel?: string;
  /** true 면 버튼 없이 고칠 때마다 바로 onSave (접수 화면) */
  live?: boolean;
  /** 왼쪽 지도에서 찍기 켜기 */
  onMapPick?: () => void;
}) {
  const [text, setText] = useState(fmt(value));
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => setText(fmt(value)), [value?.lat, value?.lng]); // eslint-disable-line react-hooks/exhaustive-deps

  const parsed = text.trim() ? parseCoordText(text) : null;
  const commit = async (t = text) => {
    const ll = t.trim() ? parseCoordText(t) : null;
    if (!t.trim()) {
      setErr('');
      if (onClear) await onClear();
      return;
    }
    if (!ll) return setErr('숫자 두 개를 "위도, 경도" 로 적어 주세요 — 예: 37.5701, 126.9992');
    setErr('');
    setBusy(true);
    try {
      await onSave(ll);
    } finally {
      setBusy(false);
    }
  };
  const here = () => {
    if (!navigator.geolocation) return setErr('이 브라우저는 위치를 읽을 수 없습니다');
    setBusy(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setBusy(false);
        const t = `${p.coords.latitude.toFixed(6)}, ${p.coords.longitude.toFixed(6)}`;
        setText(t);
        void commit(t);
      },
      (e) => {
        setBusy(false);
        setErr(`위치를 읽지 못했습니다 — ${e.message}`);
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  };

  return (
    <div className="geo-input">
      <div className="geo-row">
        <input
          type="text"
          inputMode="decimal"
          placeholder="위도, 경도 — 37.570100, 126.999200"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (live) {
              const ll = parseCoordText(e.target.value);
              if (ll) void onSave(ll);
              else if (!e.target.value.trim()) void onClear?.();
            }
          }}
          onKeyDown={(e) => e.key === 'Enter' && !live && void commit()}
          aria-label="좌표 (위도, 경도)"
        />
        {!live && (
          <button type="button" className="text-btn solid" onClick={() => void commit()} disabled={busy}>
            {saveLabel}
          </button>
        )}
        <button type="button" className="text-btn" onClick={here} disabled={busy} title="이 기기의 현재 위치">
          내 위치
        </button>
        {onMapPick && (
          <button type="button" className="text-btn" onClick={onMapPick}>
            지도에서 찍기
          </button>
        )}
      </div>
      {err ? <p className="geo-error">{err}</p> : live && text.trim() && parsed ? <p className="geo-ok">→ {fmt(parsed)}</p> : null}
    </div>
  );
}
