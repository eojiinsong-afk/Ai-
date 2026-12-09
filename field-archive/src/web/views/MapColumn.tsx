import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { GeoInput } from '../components/GeoInput';
import { api, type BookPlace, type BookSummary } from '../lib/api';
import { type LatLng } from '../lib/geo';
import { KakaoLoadError, type KakaoMaps, type KMap, type KMarker, type KMarkerImage, kakaoLoadState, kakaoLog, loadKakao, searchAddress, searchPlacesDetailed } from '../lib/kakao';
import { type KakaoLoadFail, LOAD_FAIL_TEXT, type LookupOutcome, placeStatusText, type PlaceSearchStatus, summarizeLookup } from '../lib/kakao-diag';
import { boundsOf, needsGeocode, regionOf, sameSpot, shortRegion } from '../lib/map-cluster';
import { useBookFilenames, useBooks } from '../lib/queries';
import { estimatedPlace, looksLikeAddress, needsPlaceLookup, pickPlaceWhy, placeQueries, regionFromAddress, spokenQueries } from '../lib/place-name';
import { sortRecords } from '../lib/records';
import { go } from '../lib/router';
import { showError, useUi } from '../lib/store';
import { useWorkspace } from '../lib/workspace';
import { useClassTone } from '../lib/class-color';

/** 지도에 찍을 자리 하나 (서버 /api/places 를 화면용으로) */
type Place = { center: LatLng; count: number; firstPhotoId?: string | null; source: BookPlace['source']; estimated?: { place: string; query: string } };
type Mode = { kind: 'loading' } | { kind: 'kakao'; maps: KakaoMaps } | { kind: 'fail'; code: KakaoLoadFail };


/** 지도 표식 (SVG): 동그란 머리 + 가는 침. 머리 색 = 분류 색 (17단계 팔레트). 고른 것은 크게 + 검은 테 + 흰 점 */
export const markerSvg = (on: boolean, color = '#D9D9D9') =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    on
      ? `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="34" viewBox="0 0 24 34"><rect x="11" y="18" width="2" height="16" fill="#111111"/><circle cx="12" cy="11" r="9.6" fill="${color}" stroke="#111111" stroke-width="2.4"/><circle cx="12" cy="11" r="3.2" fill="#FFFFFF"/></svg>`
      : `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="28" viewBox="0 0 18 28"><rect x="8" y="14" width="2" height="14" fill="#111111"/><circle cx="9" cy="8.5" r="7.2" fill="${color}" stroke="#111111" stroke-width="1.6"/></svg>`,
  )}`;

/**
 * 13단계 1열 · 지도 / Location — 모든 서류철을 카카오 지도 Marker 로 찍고 setBounds 로 맞춘다.
 * 표식을 누르면 가운데 열에서 그 서류철이 열린다. 아래 막대에서 위도·경도를 직접 넣거나 [지도에서 찍기] 로 지도를 눌러 저장.
 * 키가 없거나 도메인이 등록되지 않았으면 이유를 그대로 보여 주고, 좌표는 도식(PlotBoard)에 찍힌다.
 */
export function MapColumn({ openId }: { openId: string | null }) {
  const qc = useQueryClient();
  const { data } = useBooks();
  const placesQ = useQuery({ queryKey: ['places'], queryFn: api.places });
  const filenames = useBookFilenames();
  const config = useQuery({ queryKey: ['config'], queryFn: api.config, staleTime: 60_000 });
  const [lookups, setLookups] = useState<Record<string, LookupOutcome>>({});
  const [diagOpen, setDiagOpen] = useState(false);
  const pickFor = useWorkspace((s) => s.pickFor);
  const setPickFor = useWorkspace((s) => s.setPickFor);

  const all = useMemo(() => sortRecords(data?.books ?? [], true), [data]);
  const byId = useMemo(() => new Map(all.map((b) => [b.id, b])), [all]);
  const places = useMemo(() => {
    const m = new Map<string, Place>();
    for (const p of placesQ.data?.places ?? [])
      m.set(p.bookId, {
        center: { lat: p.lat, lng: p.lng },
        count: p.count,
        firstPhotoId: p.firstPhotoId,
        source: p.source,
        estimated: p.source === 'name' ? { place: p.place ?? '', query: p.query ?? '' } : undefined,
      });
    return m;
  }, [placesQ.data]);
  // 이름 검색은 직접 입력·사진 GPS 가 없는 문헌철만
  const sure = useMemo(() => new Map([...places].filter(([, p]) => p.source !== 'name')), [places]);
  const located = all.filter((b) => places.has(b.id));
  const unlocated = all.filter((b) => !places.has(b.id));

  // 좌표 막대의 대상: 열린 서류철 → 직접 고른 것 → 좌표 없는 첫 서류철
  const [chosen, setChosen] = useState<string | null>(null);
  const cur = [pickFor, openId, chosen, unlocated[0]?.id, all[0]?.id].find((id): id is string => !!id && byId.has(id)) ?? null;
  const picking = !!pickFor && pickFor === cur;

  const key = config.data?.kakaoJsKey || '';
  const [mode, setMode] = useState<Mode>({ kind: 'loading' });
  useEffect(() => {
    if (config.isPending) return;
    if (!key) {
      kakaoLog('info', LOAD_FAIL_TEXT.no_key);
      return setMode({ kind: 'fail', code: 'no_key' });
    }
    let alive = true;
    setMode({ kind: 'loading' });
    loadKakao(key)
      .then((maps) => alive && setMode({ kind: 'kakao', maps }))
      .catch((err) => alive && setMode({ kind: 'fail', code: err instanceof KakaoLoadError ? err.code : 'script_error' }));
    return () => {
      alive = false;
    };
  }, [key, config.isPending]);

  const maps = mode.kind === 'kakao' ? mode.maps : null;
  useReverseGeocode(maps, all, places);
  usePlaceLookup(maps, all, sure, filenames, (id, o) => {
    setLookups((s) => ({ ...s, [id]: o }));
    if (o.status === 'found') void qc.invalidateQueries({ queryKey: ['places'] });
  });

  const saveGeo = async (bookId: string, body: { lat: number; lng: number } | { clear: true }) => {
    try {
      const r = await api.setGeo(bookId, body);
      qc.setQueryData(['places'], { places: r.places });
      void qc.invalidateQueries({ queryKey: ['books'] });
      void qc.invalidateQueries({ queryKey: ['book', bookId] });
      const b = byId.get(bookId);
      useUi.getState().toast('clear' in body ? `${b?.title ?? ''} — 직접 입력 좌표를 지웠습니다` : `${b?.callNumber ?? b?.title ?? ''} — 좌표 ${body.lat.toFixed(5)}, ${body.lng.toFixed(5)} 저장`);
    } catch (err) {
      showError(err);
    }
  };

  /** 표식을 누르면 가운데 열에서 그 서류철을 연다 */
  const open = (bookId: string) => {
    setChosen(bookId);
    const place = places.get(bookId);
    if (place?.firstPhotoId) useUi.getState().openPhoto(place.firstPhotoId);
    go({ name: 'book', id: bookId });
  };

  const curBook = cur ? (byId.get(cur) ?? null) : null;
  const curPlace = cur ? (places.get(cur) ?? null) : null;

  return (
    <section className="ws-col col-map" aria-label="지도 / Location">
      <header className="col-head">
        <span className="col-no">01</span>
        <h2>
          지도 <small>/ Location</small>
        </h2>
        <span className="col-meta">
          {pad2(located.length)}/{pad2(all.length)} · {mode.kind === 'kakao' ? 'KAKAO MAP' : mode.kind === 'loading' ? 'LOADING…' : 'NO MAP'}
        </span>
        <button type="button" className={`col-tool${diagOpen ? ' on' : ''}`} onClick={() => setDiagOpen((v) => !v)} aria-expanded={diagOpen}>
          DIAG
        </button>
      </header>
      {diagOpen && <KakaoDiag mode={mode} hasKey={!!key} keyHead={key ? `${key.slice(0, 4)}…${key.slice(-2)}` : null} lookups={lookups} onClose={() => setDiagOpen(false)} />}
      <div className="map-stage">
        {mode.kind === 'kakao' ? (
          <KakaoBoard
            maps={mode.maps}
            located={located}
            places={places}
            selected={openId ?? cur}
            onSelect={open}
            picking={picking}
            onPick={(ll) => {
              if (!cur) return;
              setPickFor(null);
              void saveGeo(cur, ll);
            }}
          />
        ) : (
          <PlotBoard located={located} places={places} selected={openId ?? cur} onSelect={open}>
            <div className="map-message">
              {mode.kind === 'loading' ? (
                <b>카카오 지도를 불러오는 중…</b>
              ) : (
                <>
                  <b>{mode.code === 'no_key' ? '카카오 JavaScript 키가 없습니다' : '카카오 지도를 불러오지 못했습니다'}</b>
                  <span>{LOAD_FAIL_TEXT[mode.code]}</span>
                  {mode.code !== 'no_key' && (
                    <span>
                      지금 주소 <code>{window.location.origin}</code> 를 카카오 개발자 콘솔 → 플랫폼 → Web 사이트 도메인에 등록했는지 확인해 주세요.
                    </span>
                  )}
                  <span>좌표는 아래 막대에 숫자로 넣어도 이 도식에 바로 찍힙니다.</span>
                </>
              )}
            </div>
          </PlotBoard>
        )}
        <PinLegend books={located} />
      </div>

      <div className="geo-bar" aria-label="위도, 경도 입력">
        <div className="geo-bar-row">
          <select className="geo-target" value={cur ?? ''} onChange={(e) => (setChosen(e.target.value), setPickFor(null))} aria-label="좌표를 넣을 서류철">
            {unlocated.length > 0 && (
              <optgroup label={`좌표 없음 ${unlocated.length}`}>
                {unlocated.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.callNumber ?? '540.미분류'} · {b.title}
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label={`좌표 있음 ${located.length}`}>
              {located.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.callNumber ?? '540.미분류'} · {b.title}
                </option>
              ))}
            </optgroup>
          </select>
          <span className="geo-src">
            {curPlace
              ? curPlace.source === 'exif'
                ? `GPS ×${curPlace.count}`
                : curPlace.source === 'name'
                  ? `추정 "${curPlace.estimated?.place}"`
                  : '직접 입력'
              : curBook
                ? (lookups[curBook.id]?.message ?? 'NO GPS')
                : '—'}
          </span>
        </div>
        {curBook && (
          <GeoInput
            key={curBook.id}
            value={curPlace?.source === 'manual' ? curPlace.center : null}
            saveLabel="위도, 경도 저장"
            onSave={(ll) => saveGeo(curBook.id, ll)}
            onClear={curPlace?.source === 'manual' ? () => saveGeo(curBook.id, { clear: true }) : undefined}
            onMapPick={mode.kind === 'kakao' ? () => setPickFor(picking ? null : curBook.id) : undefined}
          />
        )}
        {picking && <p className="geo-picking">■ 지도에서 찍기 — 지도를 누르면 {curBook?.callNumber ?? curBook?.title} 의 좌표가 됩니다</p>}
        {curPlace && <p className="geo-now">{`${curPlace.center.lat.toFixed(6)}, ${curPlace.center.lng.toFixed(6)}`}{regionOf(curBook?.locationAddress) ? ` · ${regionOf(curBook?.locationAddress)}` : ''}</p>}
      </div>
    </section>
  );
}

const pad2 = (n: number) => String(n).padStart(2, '0');

interface BoardProps {
  located: BookSummary[];
  places: Map<string, Place>;
  selected: string | null;
  onSelect: (id: string) => void;
}

/**
 * 카카오 지도 + 진짜 kakao.maps.Marker. 문헌철이 바뀌면 모든 표식을 다시 찍고 setBounds 로 한눈에.
 * picking 이면 지도를 누른 자리를 onPick 으로 넘긴다.
 */
function KakaoBoard({ maps, located, places, selected, onSelect, picking, onPick }: BoardProps & { maps: KakaoMaps; picking: boolean; onPick: (ll: LatLng) => void }) {
  const canvas = useRef<HTMLDivElement>(null);
  const mapRef = useRef<KMap | null>(null);
  const markers = useRef(new Map<string, KMarker>());
  const handlers = useRef({ onSelect, onPick, picking });
  handlers.current = { onSelect, onPick, picking };
  // 분류 색마다 표식 그림 한 벌씩 (만든 것은 다시 쓴다)
  const tone = useClassTone();
  const imgCache = useRef(new Map<string, KMarkerImage>());
  const img = (color: string, on: boolean) => {
    const k = `${color}|${on ? 1 : 0}`;
    let m = imgCache.current.get(k);
    if (!m) {
      m = on
        ? new maps.MarkerImage(markerSvg(true, color), new maps.Size(24, 34), { offset: new maps.Point(12, 34) })
        : new maps.MarkerImage(markerSvg(false, color), new maps.Size(18, 28), { offset: new maps.Point(9, 28) });
      imgCache.current.set(k, m);
    }
    return m;
  };
  const colorOf = (id: string) => tone(located.find((b) => b.id === id)?.className);
  const toneSig = located.map((b) => tone(b.className)).join('|');

  const fit = () => {
    const map = mapRef.current;
    const pts = located.flatMap((b) => {
      const c = places.get(b.id)?.center;
      return c ? [c] : [];
    });
    if (!map || !pts.length) return;
    if (pts.length === 1 || sameSpot(pts)) {
      map.setLevel(4);
      map.panTo(new maps.LatLng(pts[0]!.lat, pts[0]!.lng));
      return;
    }
    const box = boundsOf(pts)!;
    const b = new maps.LatLngBounds();
    b.extend(new maps.LatLng(box.sw.lat, box.sw.lng));
    b.extend(new maps.LatLng(box.ne.lat, box.ne.lng));
    map.setBounds(b, 60, 60, 60, 60);
  };

  // 지도 (한 번)
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const map = new maps.Map(el, { center: new maps.LatLng(37.5665, 126.978), level: 8 });
    mapRef.current = map;
    const onClick = (e?: { latLng: { getLat(): number; getLng(): number } }) => {
      if (!handlers.current.picking || !e) return;
      handlers.current.onPick({ lat: e.latLng.getLat(), lng: e.latLng.getLng() });
    };
    maps.event.addListener(map, 'click', onClick);
    const ro = new ResizeObserver(() => map.relayout());
    ro.observe(el);
    const ms = markers.current;
    return () => {
      ro.disconnect();
      maps.event.removeListener(map, 'click', onClick);
      for (const m of ms.values()) m.setMap(null);
      ms.clear();
      mapRef.current = null;
    };
  }, [maps]);

  // 표식 다시 찍기 + 맞추기
  const sig = located.map((b) => `${b.id}@${places.get(b.id)?.center.lat},${places.get(b.id)?.center.lng}`).join('|');
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const ms = markers.current;
    for (const m of ms.values()) m.setMap(null);
    ms.clear();
    for (const b of located) {
      const c = places.get(b.id)?.center;
      if (!c) continue;
      const marker = new maps.Marker({ position: new maps.LatLng(c.lat, c.lng), map, image: img(tone(b.className), b.id === selected), title: `${b.callNumber ?? ''} ${b.title}`.trim(), clickable: true });
      maps.event.addListener(marker, 'click', () => handlers.current.onSelect(b.id));
      ms.set(b.id, marker);
    }
    kakaoLog('info', `표식 ${ms.size}개를 찍었습니다`);
    fit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, maps, toneSig]);

  // 고른 표식은 검게, 그 자리로
  useEffect(() => {
    for (const [id, m] of markers.current) {
      m.setImage(img(colorOf(id), id === selected));
      m.setZIndex(id === selected ? 10 : 1);
    }
    const c = selected ? places.get(selected)?.center : null;
    if (c && mapRef.current) mapRef.current.panTo(new maps.LatLng(c.lat, c.lng));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, sig, toneSig]);

  useEffect(() => mapRef.current?.setCursor?.(picking ? 'crosshair' : ''), [picking]);

  const zoom = (d: number) => mapRef.current?.setLevel(Math.min(14, Math.max(1, mapRef.current.getLevel() + d)), { animate: true });
  return (
    <div className={`map-board2${picking ? ' picking' : ''}`}>
      <div ref={canvas} className="kakao-canvas" />
      <div className="map-zoom2" role="group" aria-label="확대·축소">
        <button type="button" onClick={() => zoom(-1)} aria-label="확대">
          +
        </button>
        <button type="button" onClick={() => zoom(1)} aria-label="축소">
          −
        </button>
        <button type="button" onClick={fit} aria-label="모두 보기">
          전체
        </button>
      </div>
      {picking && <div className="map-hint">지도를 누르면 그 자리가 좌표로 저장됩니다</div>}
      {located.length === 0 && <div className="map-hint">좌표 없음</div>}
    </div>
  );
}

/** 카카오 지도가 없을 때: 좌표만으로 그린 흑백 도식 (점 = 문헌철) */
function PlotBoard({ located, places, selected, onSelect, children }: BoardProps & { children: ReactNode }) {
  const tone = useClassTone();
  const pts = located.flatMap((b) => {
    const c = places.get(b.id)?.center;
    return c ? [{ id: b.id, c, label: b.callNumber ?? b.title, color: tone(b.className) }] : [];
  });
  const box = boundsOf(pts.map((p) => p.c));
  const W = 1000;
  const H = 640;
  const padF = 0.12;
  const span = box ? { lat: Math.max(box.ne.lat - box.sw.lat, 0.01), lng: Math.max(box.ne.lng - box.sw.lng, 0.01) } : null;
  const xy = (c: LatLng) =>
    box && span
      ? { x: W * padF + ((c.lng - box.sw.lng) / span.lng) * W * (1 - 2 * padF), y: H * (1 - padF) - ((c.lat - box.sw.lat) / span.lat) * H * (1 - 2 * padF) }
      : { x: W / 2, y: H / 2 };
  return (
    <div className="map-board2 plot">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" aria-label="좌표 도식">
        {[1, 2, 3, 4].map((i) => (
          <line key={`v${i}`} x1={(W / 5) * i} y1={0} x2={(W / 5) * i} y2={H} stroke="#E0E0E0" strokeWidth="1" />
        ))}
        {[1, 2, 3].map((i) => (
          <line key={`h${i}`} x1={0} y1={(H / 4) * i} x2={W} y2={(H / 4) * i} stroke="#E0E0E0" strokeWidth="1" />
        ))}
        {pts.map((p) => {
          const { x, y } = xy(p.c);
          const on = p.id === selected;
          return (
            <g key={p.id} transform={`translate(${x},${y})`} onClick={() => onSelect(p.id)} style={{ cursor: 'pointer' }}>
              <circle r={on ? 8 : 6} fill={p.color} stroke="#111111" strokeWidth={on ? 2.6 : 1.6} />
              <text x={12} y={4} fontSize="12" fill="#111111" fontFamily="'Courier Prime', 'IBM Plex Mono', monospace">
                {p.label}
              </text>
            </g>
          );
        })}
      </svg>
      {children}
    </div>
  );
}

/**
 * 카카오 지도가 준비되면 레코드마다 동네 이름을 한 번 찾아 저장한다 (PDF 표지·칸막이에도 쓰인다).
 * 한 번에 하나씩, 화면을 연 동안 레코드마다 한 번만 시도.
 */
function useReverseGeocode(maps: KakaoMaps | null, books: BookSummary[], places: Map<string, Place>) {
  const tried = useRef(new Set<string>());
  const running = useRef(false);
  useEffect(() => {
    if (!maps || running.current) return;
    const todo = books.filter((b) => {
      const p = places.get(b.id);
      const fromName = (b.locationAddress as { source?: unknown } | null)?.source === 'kakao-place';
      // 이름·녹음으로 찾은 추정 위치(p.source 'name')는 이미 동네 이름이 있다 — 덮어쓰면 추정 표시가 사라진다
      return p && p.source !== 'name' && !tried.current.has(b.id) && (fromName || needsGeocode(b.locationAddress, p.center));
    });
    if (!todo.length) return;
    running.current = true;
    const geocoder = new maps.services.Geocoder();
    const lookup = (c: LatLng) =>
      new Promise<string | null>((resolve) =>
        geocoder.coord2RegionCode(c.lng, c.lat, (result, status) => {
          if (status !== maps.services.Status.OK || !result?.length) return resolve(null);
          const r = result.find((x) => x.region_type === 'B') ?? result[0]!;
          resolve(shortRegion(r.region_1depth_name, r.region_2depth_name, r.region_3depth_name) || null);
        }),
      );
    void (async () => {
      for (const b of todo) {
        tried.current.add(b.id);
        const c = places.get(b.id)!.center;
        try {
          const region = await lookup(c);
          if (region) await api.updateBook(b.id, { locationAddress: { region, lat: c.lat, lng: c.lng, source: 'kakao', at: new Date().toISOString() } });
        } catch {
          /* 다음에 화면을 열 때 다시 */
        }
      }
      running.current = false;
    })();
  }, [maps, books, places]);
}

/**
 * 사진에 GPS 가 하나도 없는 레코드: 레코드 이름 → 파일 이름 순서로 카카오 장소 검색(안 되면 주소 검색)을 해 보고,
 * 이름·주소가 맞는 장소를 찾으면 '추정 위치'로 저장한다. 화면을 연 동안 레코드마다 한 번만, 하나씩.
 * 결과(찾음 / 결과 없음 / 거절됨 …)는 NO GPS 칸과 브라우저 콘솔에 남긴다.
 */
function usePlaceLookup(
  maps: KakaoMaps | null,
  books: BookSummary[],
  gpsPlaces: Map<string, Place>,
  filenames: Map<string, string[]>,
  report: (bookId: string, o: LookupOutcome) => void,
) {
  const tried = useRef(new Set<string>());
  const running = useRef(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!maps || running.current) return;
    const todo = books.flatMap((b) => {
      // 녹음·메모에서 말한 주소·장소 (통합 분석이 끝나면 생긴다 → 그때 한 번 더)
      const spoken = spokenQueries(b.dossier?.spokenPlace);
      const key = `${b.id}|${spoken.join('/')}`;
      if (gpsPlaces.has(b.id) || tried.current.has(key) || (b.photoCount === 0 && !spoken.length)) return [];
      const queries = placeQueries(b.title, filenames.get(b.id) ?? [], b.dossier?.spokenPlace);
      if (!queries.length) {
        tried.current.add(key);
        report(b.id, summarizeLookup([], null));
        return [];
      }
      if (!needsPlaceLookup(b.locationAddress, queries, spoken)) {
        const e = estimatedPlace(b.locationAddress);
        if (e) report(b.id, { status: 'found', message: `"${e.query}" → ${e.place}`, tried: [e.query] });
        tried.current.add(key);
        return [];
      }
      return [{ b, queries, spoken, key }];
    });
    if (!todo.length) return;
    running.current = true;
    void (async () => {
      for (const { b, queries, spoken, key } of todo) {
        tried.current.add(key);
        const tries: Array<{ query: string; status: PlaceSearchStatus; count: number }> = [];
        let found: { place: string; query: string; why: 'name' | 'address' } | null = null;
        try {
          for (const q of queries) {
            const voice = spoken.includes(q);
            let pick: ReturnType<typeof pickPlaceWhy> = null;
            // 말한 주소("을지로 157")는 주소 검색부터
            if (voice && looksLikeAddress(q)) {
              const a = await searchAddress(maps, q);
              tries.push({ query: q, status: a.status, count: a.results.length });
              if (a.results.length) pick = { hit: a.results[0]!, why: 'address' };
            }
            const r = pick ? null : await searchPlacesDetailed(maps, q);
            if (r) tries.push({ query: q, status: r.status, count: r.results.length });
            if (r) pick = pickPlaceWhy(q, r.results);
            // 말한 장소 이름은 이름이 꼭 맞지 않아도 첫 결과를 받는다 (사람이 직접 말한 곳이므로)
            if (!pick && voice && r?.results.length) pick = { hit: r.results[0]!, why: 'name' };
            if (!pick && r && r.status !== 'ERROR') {
              // 장소 이름으로 못 찾으면 주소로 ("성수동", "을지로3가")
              const a = await searchAddress(maps, q);
              if (a.results.length) pick = { hit: a.results[0]!, why: 'address' };
            }
            if (!pick) continue;
            const hit = pick.hit;
            const region = regionFromAddress(hit.address_name || hit.road_address_name || '') || hit.place_name;
            await api.updateBook(b.id, {
              locationAddress: { region, lat: Number(hit.y), lng: Number(hit.x), source: 'kakao-place', from: voice ? 'voice' : 'name', place: hit.place_name || hit.address_name, query: q, at: new Date().toISOString() },
            });
            found = { place: hit.place_name || hit.address_name, query: voice ? `녹음 · ${q}` : q, why: pick.why };
            break;
          }
        } catch (err) {
          kakaoLog('warn', '추정 위치 저장 실패', b.title, err);
        }
        const outcome = summarizeLookup(tries, found);
        kakaoLog(outcome.status === 'error' ? 'warn' : 'info', `이름 검색 [${b.title}] ${outcome.status}: ${outcome.message}`, { tried: outcome.tried });
        report(b.id, outcome);
      }
      running.current = false;
      setTick((t) => t + 1);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [maps, books, gpsPlaces, filenames, tick]);
}

/** 17단계: 핀 색 = 분류 색 — 지도 오른쪽 아래 작은 범례 (찍힌 분류만) */
function PinLegend({ books }: { books: BookSummary[] }) {
  const tone = useClassTone();
  const names = [...new Set(books.map((b) => b.className ?? ''))];
  if (!names.length) return null;
  return (
    <ul className="pin-legend" aria-label="핀 색 = 분류">
      {names.map((n) => (
        <li key={n || '-'}>
          <i style={{ background: tone(n || null) }} />
          {n ? `540.${n}` : '미분류'}
        </li>
      ))}
    </ul>
  );
}

/** KAKAO DIAG — 카카오 지도·장소 검색이 실제로 되는지 한눈에 (지금 주소, 키, 스크립트, 시험 검색) */
function KakaoDiag({ mode, hasKey, keyHead, lookups, onClose }: { mode: Mode; hasKey: boolean; keyHead: string | null; lookups: Record<string, LookupOutcome>; onClose: () => void }) {
  const [test, setTest] = useState<string | null>(null);
  const origin = window.location.origin;
  const counts = Object.values(lookups).reduce<Record<string, number>>((m, o) => ({ ...m, [o.status]: (m[o.status] ?? 0) + 1 }), {});
  const runTest = async () => {
    if (mode.kind !== 'kakao') return;
    setTest('검색 중…');
    const r = await searchPlacesDetailed(mode.maps, '경복궁');
    const msg = r.status === 'OK' ? `OK — ${r.results.length}곳 (첫 결과: ${r.results[0]?.place_name ?? '-'})` : `${r.status} — ${placeStatusText(r.status, '경복궁')}`;
    kakaoLog(r.status === 'OK' ? 'info' : 'warn', '시험 검색', msg);
    setTest(msg);
  };
  const row = (k: string, ok: boolean | null, v: ReactNode) => (
    <div className="diag-row">
      <span className={`diag-dot${ok === null ? '' : ok ? ' ok' : ' bad'}`} />
      <span className="diag-k">{k}</span>
      <span className="diag-v">{v}</span>
    </div>
  );
  return (
    <div className="kakao-diag" role="dialog" aria-label="카카오 진단">
      <div className="diag-head">
        <span>KAKAO DIAG / 위치 진단</span>
        <button type="button" onClick={onClose} aria-label="닫기">
          ×
        </button>
      </div>
      {row('지금 주소', null, <code>{origin}</code>)}
      {row('JavaScript 키', hasKey, hasKey ? `있음 (${keyHead})` : LOAD_FAIL_TEXT.no_key)}
      {row(
        '지도 스크립트',
        mode.kind === 'kakao' ? true : mode.kind === 'loading' ? null : false,
        mode.kind === 'kakao' ? `불러옴${kakaoLoadState.ms !== null ? ` (${kakaoLoadState.ms}ms)` : ''}` : mode.kind === 'loading' ? '불러오는 중…' : LOAD_FAIL_TEXT[mode.code],
      )}
      {row('장소 검색 도구', mode.kind === 'kakao' ? !!mode.maps.services?.Places : null, mode.kind === 'kakao' ? (mode.maps.services?.Places ? 'services.Places 있음' : LOAD_FAIL_TEXT.no_services) : '—')}
      {row(
        '시험 검색 "경복궁"',
        test === null || test === '검색 중…' ? null : test.startsWith('OK'),
        mode.kind === 'kakao' ? (
          <>
            {test ?? '아직 안 함'}{' '}
            <button type="button" className="diag-test" onClick={() => void runTest()}>
              TEST ↵
            </button>
          </>
        ) : (
          '지도 스크립트가 있어야 시험할 수 있습니다'
        ),
      )}
      {row('이름 검색 결과', null, Object.keys(counts).length ? Object.entries(counts).map(([k, n]) => `${k} ${n}`).join(' · ') : '없음')}
      <p className="diag-note">
        안 되면 카카오 개발자 콘솔에서 확인: ① 앱 키 중 <b>JavaScript 키</b> ② 플랫폼 → Web → 사이트 도메인에 <code>{origin}</code> 등록 ③ <b>제품 설정 → 카카오맵 → 사용 설정 ON</b> (2024년 12월 이후 만든 앱은
        필수). 자세한 기록은 브라우저 개발자 도구 → Console 에서 <code>[field-archive/kakao]</code>.
      </p>
    </div>
  );
}
