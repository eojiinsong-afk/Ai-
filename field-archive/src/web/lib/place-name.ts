/**
 * 사진에 GPS 가 없을 때: 레코드(폴더) 이름·파일 이름에서 장소 이름을 뽑아 카카오 장소 검색으로 위치를 보완한다.
 * 찾은 위치는 '추정'(≈)으로 따로 표시한다 — 사진 GPS 와 섞이지 않게.
 */

/** 장소 이름 뒤에 붙는 기록용 말 — 떼고 다시 찾아 본다 ("공간 사옥 답사" → "공간 사옥") */
const TRAILING = /\s*(답사|산책|투어|방문|기록|노트|사진|스케치|탐방|기획전|특별전|상설전|전시회|전시|展|외관|내부|외부|1차|2차|\d+차|part\s*\d+|vol\.?\s*\d+)$/i;
/** 앞에 붙은 날짜 ("202604_", "2026.04 ", "2026-04-12_") */
const DATE_PREFIX = /^\s*(\d{4}[._\-\s]?\d{2}(?:[._\-\s]?\d{2})?|\d{6,8})[\s_\-.]*/;
/** 장소가 아닌 이름 */
const NOT_A_PLACE = /^(무제|제목\s*없음|untitled|new\s*folder|새\s*폴더|photos?|사진|images?|camera\s*roll|dcim|\d+)$/i;
/** 카메라가 붙이는 파일 이름 조각 */
const CAMERA_WORD = /^(img|dsc|dscn|dscf|pxl|mvimg|r\d+|p\d+|_mg|gopr|dji|screenshot|스크린샷|edited|copy|복사본)$/i;
const GENERIC = new Set(['답사', '산책', '투어', '방문', '기록', '노트', '사진', '전시', '외관', '내부', '외부', '스케치', '최종', '수정']);

const clean = (s: string) =>
  s
    .replace(/[_]+/g, ' ')
    .replace(/[()[\]{}「」『』<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** 레코드 이름에서 찾아 볼 말들: 원래 이름 → 뒤에 붙은 기록용 말을 뗀 이름 (중복 없이) */
export function titleQueries(title: string): string[] {
  // 접수할 때 저절로 붙는 이름 ("접수 2026.12.09 14:05", "AirDrop 접수 …") — 장소가 아니다
  if (/^(AirDrop\s*)?접수(\s+\d{4}[.\-]\d{1,2}[.\-]\d{1,2}.*)?$/i.test(title.trim())) return [];
  let t = clean(title.replace(DATE_PREFIX, ''));
  if (!t || NOT_A_PLACE.test(t)) return [];
  const out = [t];
  for (let i = 0; i < 3; i++) {
    const next = t.replace(TRAILING, '').trim();
    if (!next || next === t) break;
    t = next;
    if (NOT_A_PLACE.test(t)) return []; // "무제 답사 노트" — 기록용 말을 떼면 장소 이름이 남지 않는다
    if ([...t.replace(/\s/g, '')].length >= 2) out.push(t);
  }
  return [...new Set(out)];
}

/** 파일 이름에서 장소 이름처럼 보이는 한글 낱말 (여러 파일에 자주 나온 순서) — "경복궁_01.jpg" → "경복궁" */
export function filenameQueries(filenames: readonly string[], max = 2): string[] {
  const count = new Map<string, number>();
  for (const f of filenames) {
    const base = f.replace(/\.[^.]+$/, '');
    const words = new Set(
      base
        .split(/[^0-9A-Za-z가-힣]+/)
        .map((w) => w.replace(/^\d+|\d+$/g, ''))
        .filter((w) => /[가-힣]{2,}/.test(w) && !CAMERA_WORD.test(w) && !GENERIC.has(w)),
    );
    for (const w of words) count.set(w, (count.get(w) ?? 0) + 1);
  }
  return [...count.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, max)
    .map(([w]) => w);
}

/** 위치를 말할 때 뒤에 붙는 말 ("세운상가 앞", "을지로 157 근처에서") */
const SPOKEN_TAIL = /\s*(근처|부근|일대|쪽|앞|뒤|옆|건너편|맞은편|사거리|에서|에\s*있는|이에요|입니다|예요|이고|이요)+$/;

/**
 * 15단계: 녹음·메모에서 말한 주소·장소 (통합 분석의 spokenPlace) → 찾아 볼 말.
 * 원문 → 뒤에 붙은 말을 뗀 것 → 쉼표·가운뎃점으로 나눈 조각 (중복 없이, 최대 4개)
 */
export function spokenQueries(spoken: string | null | undefined): string[] {
  const t = clean(String(spoken ?? '').replace(/["'“”‘’]/g, ' '));
  if (!t || NOT_A_PLACE.test(t)) return [];
  const out: string[] = [];
  const push = (x: string) => {
    const y = x.replace(SPOKEN_TAIL, '').trim();
    if ([...y.replace(/\s/g, '')].length >= 2 && !NOT_A_PLACE.test(y)) out.push(y);
  };
  push(t);
  const parts = t.split(/\s*[,·;/]\s*/).filter(Boolean);
  if (parts.length > 1) parts.forEach(push);
  return [...new Set(out)].slice(0, 4);
}

/** 주소처럼 보이는 말 — 장소 검색보다 주소 검색을 먼저 한다 ("을지로 157", "성수동2가 300-1", "중구 을지로3가") */
export function looksLikeAddress(q: string): boolean {
  return /[가-힣](로|길)\s*\d/.test(q) || /[가-힣\d](동|가|리|읍|면)\s*\d+(-\d+)?(번지)?$/.test(q) || /^(서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)\S*\s+\S+(구|시|군)(\s|$)/.test(q);
}

/** 찾아 볼 말 전체 (말한 주소·장소 먼저 → 레코드 이름 → 파일 이름) */
export function placeQueries(title: string, filenames: readonly string[] = [], spoken?: string | null): string[] {
  return [...new Set([...spokenQueries(spoken), ...titleQueries(title), ...filenameQueries(filenames)])];
}

export interface PlaceResult {
  place_name: string;
  address_name: string;
  road_address_name?: string;
  x: string;
  y: string;
}

const squash = (s: string) => s.replace(/\s+/g, '').toLowerCase();

/**
 * 검색 결과 중 믿을 만한 첫 장소.
 *  1순위 'name'    — 찾은 말의 낱말(2글자 이상)이 모두 장소 이름에 들어 있거나, 장소 이름 전체가 찾은 말에 들어 있음
 *  2순위 'address' — 이름은 다르지만 찾은 말의 고유한 낱말(동네·길 이름 등)이 주소에 들어 있음 ("을지로 골목" → 서울 중구 을지로3가)
 * (사람 이름·일반 낱말로 엉뚱한 곳이 나오는 것을 막는다)
 */
export function pickPlaceWhy(query: string, results: readonly PlaceResult[]): { hit: PlaceResult; why: 'name' | 'address' } | null {
  const words = query.split(/\s+/).map(squash).filter((w) => [...w].length >= 2);
  if (!words.length) return null;
  const valid = results.filter((r) => Number.isFinite(Number(r.y)) && Number.isFinite(Number(r.x)) && r.y !== '' && r.x !== '');
  for (const r of valid) {
    const name = squash(r.place_name);
    if (words.every((w) => name.includes(w)) || (name.length >= 2 && squash(query).includes(name))) return { hit: r, why: 'name' };
  }
  const proper = words.filter((w) => !GENERIC.has(w) && !/^(골목|거리|일대|주변|근처|동네|시장|공원)$/.test(w));
  for (const r of valid) {
    const addr = squash(`${r.address_name} ${r.road_address_name ?? ''}`);
    if (proper.some((w) => addr.includes(w))) return { hit: r, why: 'address' };
  }
  return null;
}

export function pickPlace(query: string, results: readonly PlaceResult[]): PlaceResult | null {
  return pickPlaceWhy(query, results)?.hit ?? null;
}

/** 지번 주소 → 동네 이름 "서울 종로구 원서동 219" → "서울 종로구 원서동" */
export function regionFromAddress(address: string): string {
  return address
    .split(/\s+/)
    .filter((w) => w && !/^\d/.test(w) && !/^산\d/.test(w))
    .slice(0, 3)
    .join(' ');
}

/** 이 레코드를 이름으로 (다시) 찾아야 하는지: 이름 검색으로 찾은 적이 없거나, 이름이 바뀌어 찾았던 말이 지금 후보에 없을 때 */
export function needsPlaceLookup(addr: unknown, queries: readonly string[], preferred: readonly string[] = []): boolean {
  if (!queries.length) return false;
  const a = addr as { source?: unknown; query?: unknown; lat?: unknown; lng?: unknown } | null | undefined;
  if (!a || a.source !== 'kakao-place') return true;
  if (!Number.isFinite(a.lat) || !Number.isFinite(a.lng)) return true;
  if (typeof a.query !== 'string') return true;
  // 녹음에서 말한 장소가 새로 생겼으면 이름으로 찾은 추정 위치보다 먼저 다시 찾아 본다
  if (preferred.length && !preferred.includes(a.query)) return true;
  return !queries.includes(a.query);
}

/** 저장된 이름 검색 위치 (사진 GPS 가 없을 때만 지도에 쓴다) */
export function estimatedPlace(addr: unknown): { lat: number; lng: number; place: string; query: string } | null {
  const a = addr as { source?: unknown; lat?: unknown; lng?: unknown; place?: unknown; query?: unknown } | null | undefined;
  if (!a || a.source !== 'kakao-place') return null;
  const lat = Number(a.lat);
  const lng = Number(a.lng);
  if (typeof a.lat !== 'number' || typeof a.lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng, place: typeof a.place === 'string' ? a.place : '', query: typeof a.query === 'string' ? a.query : '' };
}
