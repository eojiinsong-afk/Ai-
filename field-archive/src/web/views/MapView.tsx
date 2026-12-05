import { useState } from 'react';
import { PageHeading } from '../components/Shell';
import { latDms, project } from '../lib/geo';
import { useBooks, useRecordNumbers, useRecordPlaces } from '../lib/queries';
import { kindLabel, pad, sortRecords } from '../lib/records';
import { go } from '../lib/router';
import { useUi } from '../lib/store';

/**
 * 03 MAP — 시안의 도식 지도판. 7단계(카카오 지도) 전까지는 실제 사진 GPS 를 이 판 위에 비례로 찍는다.
 * 위치 정보가 있는 사진이 하나도 없으면 빈 판과 안내만 보여 준다.
 */
export function MapView() {
  const { data } = useBooks();
  const numbers = useRecordNumbers();
  const places = useRecordPlaces();
  const books = sortRecords(data?.books ?? [], true);
  const located = books.filter((b) => places.has(b.id));
  const xy = project(located.map((b) => places.get(b.id)!.center));
  const [active, setActive] = useState<string | null>(null);
  const cur = active ?? located[0]?.id ?? null;

  const open = (bookId: string) => {
    const place = places.get(bookId);
    if (place) useUi.getState().openPhoto(place.firstPhotoId);
    go({ name: 'book', id: bookId });
  };
  const center = located.length ? places.get(located[0]!.id)!.center : null;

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
      <div className="map-layout">
        <div className="map-board" aria-label="Schematic map of archive locations">
          <div className="map-topline">
            <span>{center ? `${center.lat.toFixed(2)}°N — ${center.lng.toFixed(2)}°E / SURVEY GRID 04` : 'SURVEY GRID 04 / NO GPS IN ARCHIVE'}</span>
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
          {located.map((b, i) => (
            <button
              key={b.id}
              className={`map-pin${cur === b.id ? ' active' : ''}`}
              style={{ left: `${xy[i]!.x}%`, top: `${xy[i]!.y}%` }}
              type="button"
              onMouseEnter={() => setActive(b.id)}
              onFocus={() => setActive(b.id)}
              onClick={() => open(b.id)}
            >
              <span className="pin-core" />
              <span className="pin-label">
                {numbers.get(b.id)} / {b.title}
              </span>
            </button>
          ))}
          {located.length === 0 && (
            <div className="map-empty">
              <b>NO COORDINATES YET</b>
              <span>위치 정보(GPS)가 담긴 사진이 들어오면 이 판 위에 점으로 찍힙니다.</span>
              <span>KAKAO MAP / STEP 07</span>
            </div>
          )}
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
              <i className="legend-line" />
              FIELD ROUTE
            </span>
          </div>
          <div className="map-scale">
            <span>SCHEMATIC</span>
            <i />
            <span>NOT TO SCALE</span>
          </div>
        </div>
        <aside className="map-ledger">
          <div className="ledger-head">
            <div className="eyebrow">LOCATION DOSSIER / 026</div>
            <h2>FIELD POINTS</h2>
            <p>
              현장에서 수집된 공간 기록의 위치 인덱스입니다.
              <br />
              SELECT A COORDINATE TO INSPECT THE TRACK.
            </p>
          </div>
          <div className="ledger-list">
            {books.map((b) => {
              const place = places.get(b.id);
              return (
                <button key={b.id} className={`ledger-item${cur === b.id ? ' active' : ''}`} type="button" onMouseEnter={() => place && setActive(b.id)} onClick={() => open(b.id)}>
                  <span className="ledger-no">{(numbers.get(b.id) ?? '').slice(1)}</span>
                  <span>
                    <span className="ledger-name">{b.title}</span>
                    <span className="ledger-meta">
                      {place ? `${place.center.lat.toFixed(4)}, ${place.center.lng.toFixed(4)}` : 'COORDINATE NOT SET'} / {kindLabel(b.category)}
                    </span>
                  </span>
                  <span className="ledger-arrow">↗</span>
                </button>
              );
            })}
            {books.length === 0 && <div className="ledger-footer">NO RECORDS</div>}
          </div>
          <div className="ledger-footer">
            COORDINATE SYSTEM : WGS84
            <br />
            SOURCE : PHOTO EXIF GPS / {pad(located.length, 2)} OF {pad(books.length, 2)} RECORDS
          </div>
        </aside>
      </div>
    </section>
  );
}
