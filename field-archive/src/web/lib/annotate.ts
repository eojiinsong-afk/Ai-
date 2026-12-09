/**
 * 13단계 YAMP 식 본문 표시 — 글을 조각으로 나눠 종류를 붙인다 (DOM 없음, 시험 가능).
 *   kw    : 건축 용어 · 건물/프로그램 이름 → 검은 블록
 *   place : 지명 · 주소 · 동네            → 물결 밑줄
 *   date  : 날짜 · 연도 · 청구기호        → 형광펜
 * 겹치면 date > place > kw 순서로 앞선 것이 이긴다.
 */
export type MarkKind = 'kw' | 'place' | 'date';
export interface Seg {
  t: string;
  k: MarkKind | null;
}
export interface AnnotateContext {
  /** 건축 용어 · 건물 이름 (훈련 사전 + 문헌철 디테일 + 분류 + 제목) */
  keywords?: readonly string[];
  /** 이 문헌철에서 알려진 지명 (소재지 · 지도 동네 이름) */
  places?: readonly string[];
}

/** 시·도 이름 (짧은 꼴 포함) */
export const CITIES = [
  '서울특별시', '부산광역시', '대구광역시', '인천광역시', '광주광역시', '대전광역시', '울산광역시', '세종특별자치시',
  '경기도', '강원도', '강원특별자치도', '충청북도', '충청남도', '전라북도', '전북특별자치도', '전라남도', '경상북도', '경상남도', '제주특별자치도',
  '서울', '부산', '대구', '인천', '광주', '대전', '울산', '세종', '경기', '강원', '충북', '충남', '전북', '전남', '경북', '경남', '제주',
  '도쿄', '오사카', '교토', '파리', '런던', '뉴욕', '베를린',
] as const;

// 날짜·연도·청구기호
const DATE_RES: RegExp[] = [
  /\d{3}\.[가-힣A-Za-z]+-\d{4}-\d{2,3}/g, // 540.시장-2612-01
  /(?<![\d-])\d{4}[.\-/]\d{1,2}(?:[.\-/]\d{1,2})?(?![\d])/g, // 2026.12.09 · 2024.03
  /\d{4}\s?년\s?\d{1,2}\s?월(?:\s?\d{1,2}\s?일)?/g, // 2024년 3월 5일
  /(?:19|20)\d{2}\s?년대?/g, // 1968년 · 1960년대
  /(?<![\d.])(?:19|20)\d{2}(?:s|\s?–\s?(?:19|20)?\d{2})?(?![\d.])/g, // 1968 · 1960s · 1968–72
  /\d{1,2}:\d{2}/g, // 14:05
];

// 지명 뒤에 붙어 이어지는 행정구역·도로명 조각 (앞에 지명이 있을 때만)
const ADMIN_NEXT = /^[가-힣0-9]{1,8}(?:특별시|광역시|시|군|구|동|읍|면|리|로|길|가)(?:\s?\d+(?:-\d+)?(?:번지|번길|가)?)?/;
// 혼자서도 확실한 주소 조각: '종로구', '청계천로 159' (출입구·연구 같은 낱말은 뺀다)
const ADMIN_SOLO = /(?<![가-힣])(?!(?:출|입|연|가|도|창|배수|환기|통풍|채광|비상|출입)구)[가-힣]{1,4}구(?=$|[\s,.·/()]|에|의|을|를|은|는|와|과)|(?<![가-힣])[가-힣0-9]{2,8}(?:로|길)\s?\d+(?:-\d+)?/g;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface Span {
  s: number;
  e: number;
  k: MarkKind;
}

function findAll(text: string, re: RegExp, k: MarkKind, out: Span[]) {
  re.lastIndex = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (!m[0]) {
      re.lastIndex++;
      continue;
    }
    out.push({ s: m.index, e: m.index + m[0].replace(/\s+$/, '').length, k });
  }
}

function findWords(text: string, words: readonly string[], k: MarkKind, out: Span[]) {
  const list = [...new Set(words.map((w) => w.normalize('NFC').trim()).filter((w) => w.length >= 2))].sort((a, b) => b.length - a.length);
  if (!list.length) return;
  findAll(text, new RegExp(list.map(escapeRe).join('|'), 'g'), k, out);
}

/** 지명 뒤로 이어지는 주소 조각까지 늘린다: '서울' → '서울 종로구 청계천로' */
function extendPlace(text: string, sp: Span): Span {
  let e = sp.e;
  for (;;) {
    const ws = /^\s+/.exec(text.slice(e))?.[0].length ?? 0;
    const m = ADMIN_NEXT.exec(text.slice(e + ws));
    if (!m || !ws) break;
    e = e + ws + m[0].length;
  }
  return { ...sp, e };
}

/** 글을 조각으로 나눈다 */
export function annotate(text: string, ctx: AnnotateContext = {}): Seg[] {
  const src = (text ?? '').normalize('NFC');
  if (!src) return [];
  const dates: Span[] = [];
  for (const re of DATE_RES) findAll(src, re, 'date', dates);
  const places: Span[] = [];
  findWords(src, [...CITIES, ...(ctx.places ?? [])], 'place', places);
  findAll(src, ADMIN_SOLO, 'place', places);
  const kws: Span[] = [];
  findWords(src, ctx.keywords ?? [], 'kw', kws);

  // 앞선 종류가 먼저 자리를 잡고, 같은 종류 안에서는 길고 앞선 것부터
  const order = (a: Span, b: Span) => a.s - b.s || b.e - b.s - (a.e - a.s);
  const taken: Span[] = [];
  const free = (sp: Span) => taken.every((t) => sp.e <= t.s || sp.s >= t.e);
  for (const group of [dates, places.map((p) => extendPlace(src, p)), kws]) {
    for (const sp of [...group].sort(order)) {
      if (sp.e > sp.s && free(sp)) taken.push(sp);
    }
  }
  taken.sort((a, b) => a.s - b.s);

  // 붙어 있는 같은 지명 조각은 하나로 (밑줄이 끊기지 않게)
  const merged: Span[] = [];
  for (const sp of taken) {
    const last = merged[merged.length - 1];
    if (last && last.k === 'place' && sp.k === 'place' && /^\s*$/.test(src.slice(last.e, sp.s))) last.e = sp.e;
    else merged.push({ ...sp });
  }

  const out: Seg[] = [];
  let at = 0;
  for (const sp of merged) {
    if (sp.s > at) out.push({ t: src.slice(at, sp.s), k: null });
    out.push({ t: src.slice(sp.s, sp.e), k: sp.k });
    at = sp.e;
  }
  if (at < src.length) out.push({ t: src.slice(at), k: null });
  return out;
}

/** 소재지 글에서 지명 낱말을 뽑는다 ('서울 종로구 청계천로 159' → ['서울','종로구','청계천로']) */
export function placeWords(...sources: Array<string | null | undefined>): string[] {
  const out = new Set<string>();
  for (const s of sources) {
    for (const w of (s ?? '').replace(/\(추정\)/g, '').split(/[\s,/·()]+/)) {
      const t = w.trim();
      if (t.length >= 2 && /[가-힣A-Za-z]/.test(t) && !/^\d/.test(t)) out.add(t);
    }
  }
  return [...out];
}
