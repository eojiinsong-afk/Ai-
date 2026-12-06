import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PageHeading } from '../components/Shell';
import { api, type BookSummary } from '../lib/api';
import { type CrateDomain, filterRecords, readPref, safeStorage } from '../lib/crate';
import { type LatLng, latDms, project } from '../lib/geo';
import { KakaoLoadError, type KakaoMaps, type KMap, kakaoLoadState, kakaoLog, loadKakao, searchAddress, searchPlacesDetailed } from '../lib/kakao';
import { type KakaoLoadFail, LOAD_FAIL_TEXT, type LookupOutcome, placeStatusText, type PlaceSearchStatus, summarizeLookup } from '../lib/kakao-diag';
import { summarizeGpsNotes } from '../../server/images/gps-note';
import { boundsOf, clusterPoints, needsGeocode, type PinCluster, regionOf, sameSpot, shortRegion } from '../lib/map-cluster';
import { useBookFilenames, useBookGpsNotes, useBooks, useRecordNumbers, useRecordPlaces } from '../lib/queries';
import { estimatedPlace, needsPlaceLookup, pickPlaceWhy, placeQueries, regionFromAddress } from '../lib/place-name';
import { domainWord, kindLabel, pad, sortRecords } from '../lib/records';
import { go } from '../lib/router';
import { useUi } from '../lib/store';
import { useTray } from '../lib/tray-store';

const DOMAIN_KEY = 'far.map.domain';
const DOMAINS: ReadonlyArray<[CrateDomain, string]> = [
  ['all', 'ALL'],
  ['arch', 'ARCH'],
  ['exh', 'EXH'],
];
/** 화면에서 이만큼(px) 가까운 핀은 숫자 배지 하나로 묶는다 (배지+테두리 폭보다 넓게 — 배지끼리 겹치지 않게) */
const CLUSTER_PX = 56;
/** 오른쪽 위 조사표가 차지하는 폭 — 핀이 그 밑에 숨지 않게 */
const CARD_SPACE = 280;

/** estimated: 사진 GPS 가 아니라 레코드·파일 이름으로 카카오에서 찾은 추정 위치 */
type Place = { center: LatLng; count: number; firstPhotoId?: string; estimated?: { place: string; query: string } };
type Mode = { kind: 'loading' } | { kind: 'kakao'; maps: KakaoMaps } | { kind: 'schematic'; why: 'nokey' | 'offline'; code: KakaoLoadFail };
/** 핀 하나 = 레코드 하나의 화면 위치 (px) */
type Pos = Map<string, { x: number; y: number }>;

/**
 * 03 MAP — 카카오 JavaScript 키가 있으면 어두운 카카오 지도 위에, 없거나 못 불러오면 시안의 도식 지도판 위에
 * 레코드(답사 폴더)마다 사진 GPS 의 가운데를 핀으로 찍는다. 가까운 핀은 숫자 배지로 묶인다.
 */
export function MapView() {
  const { data } = useBooks();
  const numbers = useRecordNumbers();
  const gpsPlaces = useRecordPlaces();
  const filenames = useBookFilenames();
  const gpsNotes = useBookGpsNotes();
  const [lookups, setLookups] = useState<Record<string, LookupOutcome>>({});
  const [diagOpen, setDiagOpen] = useState(false);
  const config = useQuery({ queryKey: ['config'], queryFn: api.config, staleTime: Infinity });
  const [domain, setDomainState] = useState<CrateDomain>(() => readPref(DOMAIN_KEY, ['all', 'arch', 'exh'], 'all'));
  const setDomain = (d: CrateDomain) => {
    try {
      safeStorage()?.setItem(DOMAIN_KEY, d);
    } catch {
      /* 이번 화면에서만 */
    }
    setDomainState(d);
  };

  const all = useMemo(() => sortRecords(data?.books ?? [], true), [data]);
  // 사진 GPS 가 늘 먼저. GPS 가 없는 레코드만 이름으로 찾은 추정 위치(≈)를 쓴다.
  const places = useMemo(() => {
    const m = new Map<string, Place>(gpsPlaces);
    for (const b of all) {
      if (m.has(b.id)) continue;
      const e = estimatedPlace(b.locationAddress);
      if (e) m.set(b.id, { center: { lat: e.lat, lng: e.lng }, count: 0, estimated: { place: e.place, query: e.query } });
    }
    return m;
  }, [gpsPlaces, all]);
  const books = useMemo(() => filterRecords(all, domain), [all, domain]);
  const located = books.filter((b) => places.has(b.id));
  const noGps = books.filter((b) => !places.has(b.id));
  const byId = useMemo(() => new Map(all.map((b) => [b.id, b])), [all]);

  const [selected, setSelected] = useState<string | null>(null);
  const cur = selected && located.some((b) => b.id === selected) ? selected : (located[0]?.id ?? null);

  // 카카오 지도: 키가 있으면 불러 보고, 안 되면 도식 지도판
  const key = config.data?.kakaoJsKey ?? null;
  const [mode, setMode] = useState<Mode>({ kind: 'loading' });
  useEffect(() => {
    if (config.isPending) return;
    if (!key) {
      kakaoLog('info', `카카오 키 없음 — 도식 지도판으로 표시 (${LOAD_FAIL_TEXT.no_key})`);
      return setMode({ kind: 'schematic', why: 'nokey', code: 'no_key' });
    }
    let alive = true;
    setMode({ kind: 'loading' });
    loadKakao(key)
      .then((maps) => alive && setMode({ kind: 'kakao', maps }))
      .catch((err) => alive && setMode({ kind: 'schematic', why: 'offline', code: err instanceof KakaoLoadError ? err.code : 'script_error' }));
    return () => {
      alive = false;
    };
  }, [key, config.isPending]);

  useReverseGeocode(mode.kind === 'kakao' ? mode.maps : null, all, gpsPlaces);
  usePlaceLookup(mode.kind === 'kakao' ? mode.maps : null, all, gpsPlaces, filenames, (id, o) => setLookups((s) => ({ ...s, [id]: o })));

  const open = (bookId: string) => {
    const place = places.get(bookId);
    if (place?.firstPhotoId) useUi.getState().openPhoto(place.firstPhotoId);
    go({ name: 'book', id: bookId });
  };

  const center = cur ? places.get(cur)?.center : null;
  const boardProps: BoardProps = {
    located,
    places,
    numbers,
    selected: cur,
    onSelect: setSelected,
    card: cur ? <SelectedCard book={byId.get(cur)!} no={numbers.get(cur) ?? '···'} place={places.get(cur)!} onOpen={() => open(cur)} /> : null,
  };

  return (
    <section className="screen" aria-label="MAP">
      <PageHeading
        kicker="GEOGRAPHIC INDEX / FIELD ROUTES"
        title="SPATIAL"
        accent="TRACE"
        after=" MAP"
        right={
          <div className="heading-index">
            <span>{center ? `${latDms(center.lat)}` : 'NO SIGNAL'}</span>
            <i className="index-rule" />
            <strong>{pad(located.length, 2)} POINTS</strong>
          </div>
        }
      />
      <div className="crate-toolbar map-toolbar">
        <div className="left">
          <span className="label">03 / FIELD POINTS</span>
          <span className="count">{pad(located.length, 2)}</span>
          <div className="filter-tabs" role="radiogroup" aria-label="Domain">
            {DOMAINS.map(([d, label]) => (
              <button key={d} type="button" role="radio" aria-checked={domain === d} className={`filter-tab${domain === d ? ' active' : ''}`} onClick={() => setDomain(d)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="right">
          <button type="button" className={`filter-tab diag-btn${diagOpen ? ' active' : ''}${mode.kind === 'schematic' && mode.why === 'offline' ? ' warn' : ''}`} onClick={() => setDiagOpen((v) => !v)} aria-expanded={diagOpen}>
            KAKAO DIAG
          </button>
          <span className={`map-mode${mode.kind === 'kakao' ? ' live' : ''}`}>
            <i />
            {mode.kind === 'kakao' ? 'KAKAO MAP' : mode.kind === 'loading' ? 'CONNECTING…' : 'SCHEMATIC'}
          </span>
        </div>
      </div>
      {diagOpen && <KakaoDiag mode={mode} hasKey={!!key} keyHead={key ? `${key.slice(0, 4)}…${key.slice(-2)}` : null} lookups={lookups} onClose={() => setDiagOpen(false)} />}
      <div className="map-layout">
        {mode.kind === 'kakao' ? (
          <KakaoBoard maps={mode.maps} {...boardProps} />
        ) : (
          <SchematicBoard {...boardProps} status={mode.kind === 'loading' ? 'CONNECTING KAKAO MAP…' : mode.why === 'nokey' ? 'KAKAO KEY NOT SET' : 'KAKAO MAP OFFLINE'} />
        )}
        <aside className="map-ledger">
          <div className="ledger-head">
            <div className="eyebrow">LOCATION DOSSIER / {pad(books.length)}</div>
            <h2>FIELD POINTS</h2>
            <p>
              현장에서 수집된 공간 기록의 위치 인덱스입니다.
              <br />
              SELECT A COORDINATE TO INSPECT THE TRACK.
            </p>
          </div>
          <div className="ledger-list">
            {located.map((b) => {
              const place = places.get(b.id)!;
              return (
                <div key={b.id} className={`ledger-item${cur === b.id ? ' active' : ''}`}>
                  <button type="button" className="ledger-select" onClick={() => setSelected(b.id)} aria-pressed={cur === b.id}>
                    <span className="ledger-no">{(numbers.get(b.id) ?? '').slice(1)}</span>
                    <span>
                      <span className="ledger-name">{b.title}</span>
                      <span className="ledger-meta">
                        {place.estimated && <em className="ledger-est">≈ NAME MATCH</em>}
                        {regionOf(b.locationAddress) ?? `${place.center.lat.toFixed(4)}, ${place.center.lng.toFixed(4)}`} / {kindLabel(b.category)}
                      </span>
                    </span>
                  </button>
                  <button type="button" className="ledger-arrow" onClick={() => open(b.id)} aria-label={`${b.title} 열기`}>
                    ↗
                  </button>
                </div>
              );
            })}
            {noGps.length > 0 && (
              <div className="ledger-nogps" role="group" aria-label="NO GPS">
                <div className="ledger-nogps-head">
                  <span>NO GPS · LOCATION UNSET</span>
                  <strong>{pad(noGps.length, 2)}</strong>
                </div>
                <p className="ledger-nogps-note">
                  {mode.kind === 'kakao'
                    ? '사진에 위치 정보가 없고, 레코드·파일 이름으로도 장소를 찾지 못했습니다.'
                    : '사진에 위치 정보가 없습니다. 카카오 키를 넣으면 레코드·파일 이름으로 장소를 찾아 봅니다.'}
                </p>
                {noGps.map((b) => (
                  <button key={b.id} type="button" className="ledger-item nogps" onClick={() => open(b.id)}>
                    <span className="ledger-no">{(numbers.get(b.id) ?? '').slice(1)}</span>
                    <span>
                      <span className="ledger-name">{b.title}</span>
                      <span className="ledger-meta">LOCATION NOT RECORDED / {kindLabel(b.category)}</span>
                      <span className="ledger-why">
                        <b>사진</b> {b.photoCount === 0 ? '사진 없음' : summarizeGpsNotes(gpsNotes.get(b.id) ?? [])}
                      </span>
                      <span className="ledger-why">
                        <b>이름 검색</b>{' '}
                        {mode.kind === 'kakao'
                          ? (lookups[b.id]?.message ?? (placeQueries(b.title, filenames.get(b.id) ?? []).length ? '찾는 중…' : '레코드·파일 이름에서 장소 이름을 찾지 못함'))
                          : mode.kind === 'loading'
                            ? '카카오 연결 중…'
                            : `안 함 — ${LOAD_FAIL_TEXT[mode.code]}`}
                      </span>
                    </span>
                    <span className="ledger-arrow">↗</span>
                  </button>
                ))}
              </div>
            )}
            {books.length === 0 && <div className="ledger-footer">NO RECORDS</div>}
          </div>
          <div className="ledger-footer">
            COORDINATE SYSTEM : WGS84
            <br />
            SOURCE : PHOTO EXIF GPS{mode.kind === 'kakao' ? ' · KAKAO REGION' : ''}{located.some((b) => places.get(b.id)?.estimated) ? ' · ≈ NAME MATCH' : ''} / {pad(located.length, 2)} OF {pad(books.length, 2)} RECORDS
          </div>
        </aside>
      </div>
    </section>
  );
}

interface BoardProps {
  located: BookSummary[];
  places: Map<string, Place>;
  numbers: Map<string, string>;
  selected: string | null;
  onSelect: (id: string) => void;
  card: ReactNode;
}

/** 지도 위 핀·숫자 배지·묶음 목록 — 카카오 지도와 도식 지도판이 함께 쓴다 */
function PinLayer({
  located,
  pos,
  numbers,
  selected,
  onSelect,
  onCluster,
  list,
  closeList,
  places,
}: {
  located: BookSummary[];
  pos: Pos;
  numbers: Map<string, string>;
  selected: string | null;
  onSelect: (id: string) => void;
  onCluster: (c: PinCluster) => void;
  list: PinCluster | null;
  closeList: () => void;
  places: Map<string, Place>;
}) {
  const byId = new Map(located.map((b) => [b.id, b]));
  const clusters = clusterPoints(
    located.flatMap((b) => {
      const p = pos.get(b.id);
      return p ? [{ id: b.id, ...p }] : [];
    }),
    CLUSTER_PX,
  );
  return (
    <div className="pin-layer">
      {clusters.map((c) => {
        if (c.ids.length === 1) {
          const b = byId.get(c.ids[0]!)!;
          return (
            <button key={b.id} className={`map-pin${selected === b.id ? ' active' : ''}${places.get(b.id)?.estimated ? ' estimated' : ''}`} style={{ left: c.x, top: c.y }} type="button" onClick={() => onSelect(b.id)} data-book={b.title}>
              <span className="pin-core" />
              <span className="pin-label">
                {places.get(b.id)?.estimated ? '≈ ' : ''}
                {numbers.get(b.id)} / {b.title}
              </span>
            </button>
          );
        }
        const hot = selected !== null && c.ids.includes(selected);
        return (
          <button
            key={c.ids.join()}
            className={`map-cluster${hot ? ' active' : ''}`}
            style={{ left: c.x, top: c.y }}
            type="button"
            onClick={() => onCluster(c)}
            aria-label={`${c.ids.length}개 레코드 묶음`}
            title={c.ids.map((id) => byId.get(id)?.title).join(' · ')}
          >
            <strong>{pad(c.ids.length, 2)}</strong>
          </button>
        );
      })}
      {list && (
        <div className="cluster-list" style={{ left: list.x, top: list.y }} role="dialog" aria-label="이 자리의 레코드">
          <div className="cluster-list-head">
            <span>
              {pad(list.ids.length, 2)} RECORDS{' '}
              {(() => {
                const r = list.ids.map((id) => regionOf(byId.get(id)?.locationAddress)).find(Boolean);
                return r ? `/ ${r}` : '';
              })()}
            </span>
            <button type="button" onClick={closeList} aria-label="닫기">
              ×
            </button>
          </div>
          {list.ids.map((id) => {
            const b = byId.get(id);
            if (!b) return null;
            return (
              <button
                key={id}
                type="button"
                className={selected === id ? 'active' : ''}
                onClick={() => {
                  onSelect(id);
                  closeList();
                }}
              >
                <span className="ledger-no">{(numbers.get(id) ?? '').slice(1)}</span>
                <span className="cluster-list-name">{b.title}</span>
                <span className="cluster-list-meta">
                  {b.visitYm ?? 'UNDATED'} · {kindLabel(b.category)} · {places.get(id)?.estimated ? '≈ NAME' : `${pad(places.get(id)?.count ?? 0, 2)} GPS`}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** 지금 고른 레코드 조사표 — 열기·트레이에 담기 */
function SelectedCard({ book, no, place, onOpen }: { book: BookSummary; no: string; place: Place; onOpen: () => void }) {
  const region = regionOf(book.locationAddress);
  return (
    <div className="map-card" aria-live="polite">
      <div className="map-card-head">
        <span className="eyebrow">SELECTED / REC-{no}</span>
        <span className="map-card-count">{pad(book.photoCount, 2)} TRACKS</span>
      </div>
      <h3>{book.title}</h3>
      <div className="map-card-rows">
        <span className="meta-key">DATE</span>
        <span>{book.visitYm ?? 'UNDATED'}</span>
        <span className="meta-key">DOMAIN</span>
        <span>{domainWord(book.category)}</span>
        <span className="meta-key">REGION</span>
        <span>{region ?? '—'}</span>
        <span className="meta-key">COORD</span>
        <span>
          {place.estimated ? '≈ ' : ''}
          {place.center.lat.toFixed(4)}, {place.center.lng.toFixed(4)}
        </span>
        <span className="meta-key">SOURCE</span>
        <span title={place.estimated ? `"${place.estimated.query}" → ${place.estimated.place}` : undefined}>
          {place.estimated ? `이름 검색 · ${place.estimated.place || place.estimated.query}` : `사진 GPS · ${pad(place.count, 2)}장`}
        </span>
      </div>
      <div className="map-card-actions">
        <button type="button" className="action-btn primary" onClick={onOpen}>
          <span className="mini-cross" />
          OPEN ↗
        </button>
        <button type="button" className="action-btn tray-btn" onClick={() => void useTray.getState().addRecords([book.id])} disabled={book.photoCount === 0}>
          + 담기
        </button>
      </div>
    </div>
  );
}

/** 판 크기를 재어 두기 (핀 위치 px 계산용) */
function useSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

/** 키가 없을 때: 시안의 도식 지도판. 좌표 비례로 찍고, 묶음을 누르면 목록 */
function SchematicBoard({ located, places, numbers, selected, onSelect, card, status }: BoardProps & { status: string }) {
  const board = useRef<HTMLDivElement>(null);
  const size = useSize(board);
  const [list, setList] = useState<PinCluster | null>(null);
  const xy = project(located.map((b) => places.get(b.id)!.center));
  // 오른쪽 위 조사표 자리는 비워 두고 찍는다
  const usable = size.w > 760 ? size.w - CARD_SPACE : size.w;
  const pos: Pos = new Map(located.map((b, i) => [b.id, { x: (xy[i]!.x / 100) * usable, y: (xy[i]!.y / 100) * size.h }]));
  const ids = located.map((b) => b.id).join();
  useEffect(() => setList(null), [ids]);
  const c = located.length ? places.get(located[0]!.id)!.center : null;

  return (
    <div ref={board} className="map-board schematic" aria-label="Schematic map of archive locations" data-mode="schematic">
      <div className="map-topline">
        <span>{c ? `SCHEMATIC / ${status} / ${c.lat.toFixed(2)}°N — ${c.lng.toFixed(2)}°E` : `SCHEMATIC / ${status}`}</span>
        <strong>{located.length ? 'FIELD SIGNAL : ACTIVE' : 'FIELD SIGNAL : STANDBY'}</strong>
      </div>
      <svg className="map-svg" viewBox="0 0 1000 700" preserveAspectRatio="none" aria-hidden="true">
        <path className="contour" d="M-30 115 C120 65 170 160 300 110 S500 54 610 120 S800 190 1030 90" />
        <path className="contour" d="M-30 150 C120 100 170 195 300 145 S500 89 610 155 S800 225 1030 125" />
        <path className="contour" d="M-30 505 C110 455 185 530 310 485 S510 430 650 490 S830 565 1030 470" />
        <path className="contour" d="M-30 545 C110 495 185 570 310 525 S510 470 650 530 S830 605 1030 510" />
        {located.length > 1 && <path d={`M${xy.map((p) => `${p.x * 10} ${p.y * 7}`).join(' L')}`} />}
        <path className="route-secondary" d="M30 365 L180 330 L310 375 L450 185 L620 210 L850 520" />
        <path className="route-secondary" d="M110 160 L230 490 L495 350 L690 470 L930 170" />
        <path className="route-secondary" d="M360 520 L450 620 L690 470 L790 205 L960 400" />
      </svg>
      {size.w > 0 && <PinLayer located={located} pos={pos} numbers={numbers} selected={selected} onSelect={onSelect} onCluster={setList} list={list} closeList={() => setList(null)} places={places} />}
      {located.length === 0 && (
        <div className="map-empty">
          <b>NO COORDINATES YET</b>
          <span>위치 정보(GPS)가 담긴 사진이 들어오면 이 판 위에 점으로 찍힙니다.</span>
          <span>{status}</span>
        </div>
      )}
      {card}
      <Legend />
      <div className="map-scale">
        <span>SCHEMATIC</span>
        <i />
        <span>NOT TO SCALE</span>
      </div>
    </div>
  );
}

function Legend() {
  return (
    <div className="map-legend">
      <span className="legend-item">
        <i className="legend-dot" />
        ARCHIVE POINT
      </span>
      <span className="legend-item">
        <i className="legend-dot red" />
        SELECTED
      </span>
      <span className="legend-item">
        <i className="legend-cluster">03</i>
        GROUPED
      </span>
    </div>
  );
}

/** 카카오 지도: 지도 그림은 어둡게 뒤집고, 핀은 그 위 따로 된 층에 그린다 (필터에 핀 색이 바래지 않게) */
function KakaoBoard({ maps, located, places, numbers, selected, onSelect, card }: BoardProps & { maps: KakaoMaps }) {
  const canvas = useRef<HTMLDivElement>(null);
  const mapRef = useRef<KMap | null>(null);
  const [pos, setPos] = useState<Pos>(new Map());
  const [level, setLevel] = useState(0);
  const [list, setList] = useState<PinCluster | null>(null);
  const locatedRef = useRef(located);
  locatedRef.current = located;
  const placesRef = useRef(places);
  placesRef.current = places;

  const reproject = () => {
    const map = mapRef.current;
    if (!map) return;
    const proj = map.getProjection();
    const next: Pos = new Map();
    for (const b of locatedRef.current) {
      const c = placesRef.current.get(b.id)?.center;
      if (!c) continue;
      const p = proj.containerPointFromCoords(new maps.LatLng(c.lat, c.lng));
      next.set(b.id, { x: p.x, y: p.y });
    }
    setPos(next);
    setLevel(map.getLevel());
  };

  const fit = (ids: readonly string[], pad = 70) => {
    const map = mapRef.current;
    const pts = ids.flatMap((id) => {
      const c = placesRef.current.get(id)?.center;
      return c ? [c] : [];
    });
    const box = boundsOf(pts);
    if (!map || !box) return;
    if (pts.length === 1 || sameSpot(pts)) {
      map.setLevel(4);
      map.panTo(new maps.LatLng(pts[0]!.lat, pts[0]!.lng));
      return;
    }
    const b = new maps.LatLngBounds();
    b.extend(new maps.LatLng(box.sw.lat, box.sw.lng));
    b.extend(new maps.LatLng(box.ne.lat, box.ne.lng));
    const wide = (canvas.current?.clientWidth ?? 0) > 760;
    map.setBounds(b, pad, wide ? pad + CARD_SPACE : pad, pad, pad);
  };

  // 지도 만들기 (한 번)
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const first = locatedRef.current[0] && placesRef.current.get(locatedRef.current[0].id)?.center;
    const map = new maps.Map(el, { center: new maps.LatLng(first?.lat ?? 37.5759, first?.lng ?? 126.9768), level: 6 });
    mapRef.current = map;
    let raf = 0;
    const onMove = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(reproject);
    };
    const onZoom = () => {
      setList(null);
      onMove();
    };
    maps.event.addListener(map, 'bounds_changed', onMove);
    maps.event.addListener(map, 'zoom_changed', onZoom);
    maps.event.addListener(map, 'idle', onMove);
    const ro = new ResizeObserver(() => {
      map.relayout();
      onMove();
    });
    ro.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      maps.event.removeListener(map, 'bounds_changed', onMove);
      maps.event.removeListener(map, 'zoom_changed', onZoom);
      maps.event.removeListener(map, 'idle', onMove);
      mapRef.current = null;
    };
  }, [maps]);

  // 분야를 바꾸면 보이는 핀에 맞춰 다시 맞춘다
  const ids = located.map((b) => b.id).join();
  useEffect(() => {
    setList(null);
    fit(locatedRef.current.map((b) => b.id));
    reproject();
  }, [ids]);

  // 장부에서 고르면 그 자리로
  const firstSelect = useRef(true);
  useEffect(() => {
    if (firstSelect.current) {
      firstSelect.current = false;
      return;
    }
    const c = selected ? placesRef.current.get(selected)?.center : null;
    if (c && mapRef.current) mapRef.current.panTo(new maps.LatLng(c.lat, c.lng));
  }, [selected]);

  const onCluster = (c: PinCluster) => {
    const map = mapRef.current;
    if (!map) return;
    const pts = c.ids.flatMap((id) => {
      const p = placesRef.current.get(id)?.center;
      return p ? [p] : [];
    });
    // 더 확대해도 안 갈라지는 자리(거의 같은 곳·이미 가까이)는 목록으로
    if (map.getLevel() <= 2 || sameSpot(pts)) setList(c);
    else fit(c.ids, 90);
  };

  const zoom = (d: number) => mapRef.current?.setLevel(Math.min(14, Math.max(1, mapRef.current.getLevel() + d)), { animate: true });
  const cen = mapRef.current?.getCenter();

  return (
    <div className="map-board kakao" aria-label="Kakao map of archive locations" data-mode="kakao">
      <div ref={canvas} className="kakao-canvas" />
      <div className="kakao-tint" aria-hidden="true" />
      <div className="map-topline">
        <span>
          KAKAO MAP / LEVEL {pad(level, 2)}
          {cen ? ` / ${cen.getLat().toFixed(4)}°N — ${cen.getLng().toFixed(4)}°E` : ''}
        </span>
        <strong>{located.length ? 'FIELD SIGNAL : ACTIVE' : 'FIELD SIGNAL : STANDBY'}</strong>
      </div>
      <PinLayer located={located} pos={pos} numbers={numbers} selected={selected} onSelect={onSelect} onCluster={onCluster} list={list} closeList={() => setList(null)} places={places} />
      <div className="map-zoom" role="group" aria-label="Zoom">
        <button type="button" onClick={() => zoom(-1)} aria-label="확대">
          +
        </button>
        <button type="button" onClick={() => zoom(1)} aria-label="축소">
          −
        </button>
        <button type="button" onClick={() => fit(located.map((b) => b.id))} aria-label="모두 보기">
          FIT
        </button>
      </div>
      {located.length === 0 && (
        <div className="map-empty">
          <b>NO COORDINATES YET</b>
          <span>위치 정보(GPS)가 담긴 사진이 들어오면 지도 위에 점으로 찍힙니다.</span>
          <span>KAKAO MAP</span>
        </div>
      )}
      {card}
      <Legend />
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
      return p && !tried.current.has(b.id) && (fromName || needsGeocode(b.locationAddress, p.center));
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
      if (gpsPlaces.has(b.id) || tried.current.has(b.id) || b.photoCount === 0) return [];
      const queries = placeQueries(b.title, filenames.get(b.id) ?? []);
      if (!queries.length) {
        tried.current.add(b.id);
        report(b.id, summarizeLookup([], null));
        return [];
      }
      if (!needsPlaceLookup(b.locationAddress, queries)) {
        const e = estimatedPlace(b.locationAddress);
        if (e) report(b.id, { status: 'found', message: `"${e.query}" → ${e.place}`, tried: [e.query] });
        tried.current.add(b.id);
        return [];
      }
      return [{ b, queries }];
    });
    if (!todo.length) return;
    running.current = true;
    void (async () => {
      for (const { b, queries } of todo) {
        tried.current.add(b.id);
        const tries: Array<{ query: string; status: PlaceSearchStatus; count: number }> = [];
        let found: { place: string; query: string; why: 'name' | 'address' } | null = null;
        try {
          for (const q of queries) {
            const r = await searchPlacesDetailed(maps, q);
            tries.push({ query: q, status: r.status, count: r.results.length });
            let pick = pickPlaceWhy(q, r.results);
            if (!pick && r.status !== 'ERROR') {
              // 장소 이름으로 못 찾으면 주소로 ("성수동", "을지로3가")
              const a = await searchAddress(maps, q);
              if (a.results.length) pick = { hit: a.results[0]!, why: 'address' };
            }
            if (!pick) continue;
            const hit = pick.hit;
            const region = regionFromAddress(hit.address_name || hit.road_address_name || '') || hit.place_name;
            await api.updateBook(b.id, {
              locationAddress: { region, lat: Number(hit.y), lng: Number(hit.x), source: 'kakao-place', place: hit.place_name, query: q, at: new Date().toISOString() },
            });
            found = { place: hit.place_name, query: q, why: pick.why };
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
