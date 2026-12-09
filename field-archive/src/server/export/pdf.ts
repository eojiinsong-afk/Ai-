/**
 * 13단계: '스캔한 서류철' 모양의 A4 세로 PDF — 무채색.
 *   · 모든 페이지 위: 겹쳐 꽂힌 서류철 3장의 계단식 색인 탭 (맨 앞 탭 = 청구기호, 가운데 = 분류, 뒤 = ARCHIVIST)
 *   · 모든 페이지 왼쪽: 은은한 바인더 펀치 구멍 3개
 *   ① 요약 페이지: 문헌철마다 청구기호 · 3줄 초록 · 서지 항목 (넘치면 다음 페이지로)
 *   ② 도판 페이지: 한 페이지에 사진 2장을 위아래로, 한 장이 A4 의 거의 절반 (가운데 잘라 채우기)
 *      · 사진 왼쪽 위: 흰(#FFFFFF) 바탕 · 모서리 0 · 1pt 검은 테두리 라벨 상자 (청구기호 · 도판 번호 · 키워드)
 *      · 사진 오른쪽 아래: © 2026 EOJIN. All rights reserved.
 *   ③ 마지막: 필름 밀착 인화 페이지 (#141414 바탕 + A1, A2 … 좌표)
 * 글꼴: 청구기호·탭·날짜·좌표는 타자기체 Courier (PDF 기본 글꼴, 따로 넣을 파일 없음),
 *       본문은 Noto Sans KR (한글) + Jost (Futura 계열) — 글자마다 알맞은 글꼴로 나눠 찍는다.
 */
import path from 'node:path';
import fontkit from '@pdf-lib/fontkit';
import { type Color, PDFDocument, type PDFFont, type PDFImage, type PDFPage, rgb, StandardFonts } from 'pdf-lib';
import sharp from 'sharp';
import type { Book } from '../db/repo/books';
import type { Photo } from '../db/repo/photos';
import { CLASS_PREFIX } from '../archivist/catalog';
import { type FontRole, subsetFonts } from './fonts';
import { type ArtworkInfo, chunk, groupByRecord, type PdfTheme, type PerPage, periodOf } from './layout';

export interface ExportPhoto {
  photo: Photo;
  /** 짝 지어진 작품 캡션 (작가·작품명·연도) */
  artwork: ArtworkInfo | null;
}

export interface ExportInput {
  title: string;
  keywords: string[];
  /** 예전 설정 (12단계부터 늘 한 페이지 2장) */
  perPage?: PerPage;
  /** 예전 설정 (12단계부터 늘 흰 종이 흑백) */
  theme?: PdfTheme;
  /** A4 세로(기본) · 가로 — 디자인은 같고, 도판 두 칸이 위아래 ↔ 좌우로 바뀐다 */
  orientation?: Orientation;
  photos: ExportPhoto[];
  books: Map<string, Book>;
  dataDir: string;
  now?: Date;
}

export interface ExportResult {
  pdf: Uint8Array;
  pages: number;
  records: number;
  tracks: number;
}

/** 모든 도판 위에 찍는 저작권 문구 */
export const COPYRIGHT = '© 2026 EOJIN. All rights reserved.';

// ── 크기 (pt) — A4 세로 · 가로 ──
export type Orientation = 'portrait' | 'landscape';
export const ORIENTATIONS: readonly Orientation[] = ['portrait', 'landscape'];
export const PAGE_W = 595.28;
export const PAGE_H = 841.89;
const BODY_L = 14; // 맨 앞 서류철 왼쪽 끝
/** 계단식 탭: 뒤 → 가운데 → 앞 서류철의 윗변 */
const STEPS = [20, 27, 34] as const;
const TAB_H = 15;
const HOLE_X = 27; // 펀치 구멍 가운데
const M = 44; // 왼쪽 여백 (펀치 구멍 오른쪽)
const MR = 22; // 오른쪽 여백
const TOP = 54; // 탭 머리 아래
const GAP = 10; // 사진 두 장 사이

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
/**
 * 쪽 크기와 도판 두 칸. 세로 A4 는 위아래로 가로형 칸 2개,
 * 가로 A4 는 좌우로 세로형 칸 2개 — 어느 쪽이든 한 장 = A4 의 절반을 꽉 채운다.
 */
export function pageGeometry(orientation: Orientation = 'portrait') {
  const landscape = orientation === 'landscape';
  const W = landscape ? PAGE_H : PAGE_W;
  const H = landscape ? PAGE_W : PAGE_H;
  const BOTTOM = H - 26; // 꼬리줄 위
  const contentW = W - M - MR;
  const bodyH = BOTTOM - TOP;
  const plates: [Box, Box] = landscape
    ? [
        { x: M, y: TOP, w: (contentW - GAP) / 2, h: bodyH },
        { x: M + (contentW - GAP) / 2 + GAP, y: TOP, w: (contentW - GAP) / 2, h: bodyH },
      ]
    : [
        { x: M, y: TOP, w: contentW, h: (bodyH - GAP) / 2 },
        { x: M, y: TOP + (bodyH - GAP) / 2 + GAP, w: contentW, h: (bodyH - GAP) / 2 },
      ];
  return { orientation, W, H, BODY_R: W - 14, BOTTOM, contentW, plates, filmCols: landscape ? 7 : 5 };
}
/** 도판 한 칸 (세로 A4 의 거의 절반) */
export const SLOT = { x: M, w: pageGeometry().plates[0].w, h: pageGeometry().plates[0].h };

const grey = (v: number) => rgb(v / 255, v / 255, v / 255);
/** 완전한 무채색만 (R = G = B) */
const INK = grey(0);
const INK2 = grey(17);
const SUB = grey(102);
const LINE = grey(204);
const HAIR = grey(224);
const PANEL = grey(242);
const PAPER = grey(255);
const FILM = grey(20); // #141414
const FILM_EDGE = grey(34);
const FILM_SUB = grey(170);
/** 서류철 종이: 맨 앞 #FAFAF8, 뒤로 갈수록 조금 진하게 */
const FOLDER = rgb(250 / 255, 250 / 255, 248 / 255);
const FOLDER_MID = rgb(240 / 255, 240 / 255, 236 / 255);
const FOLDER_BACK = rgb(228 / 255, 228 / 255, 224 / 255);
const HOLE = rgb(232 / 255, 232 / 255, 228 / 255);
const HOLE_EDGE = grey(150);

/** Courier(WinAnsi)로 찍을 수 있는 글자 — 나머지(한글 등)는 Noto Sans KR 로 */
const MONO_EXTRA = new Set([...'©°·—–…×'].map((c) => c.codePointAt(0)!));
const monoOk = (cp: number) => (cp >= 0x20 && cp <= 0x7e) || MONO_EXTRA.has(cp);

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const stamp = (at: string | null) => {
  const m = at && /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(at);
  return m ? `${m[1]}.${m[2]}.${m[3]} / ${m[4]}:${m[5]}` : '';
};
const dms = (v: number, pos: string, neg: string) => {
  const a = Math.abs(v);
  const d = Math.floor(a);
  const mf = (a - d) * 60;
  const m = Math.floor(mf);
  const s = ((mf - m) * 60).toFixed(1);
  return `${d}°${pad(m)}′${s.padStart(4, '0')}″${v >= 0 ? pos : neg}`;
};
const coordOf = (lat: number, lng: number) => `${dms(lat, 'N', 'S')} ${dms(lng, 'E', 'W')}`;
const domainWord = (d: string | null | undefined) => (d === '전시' ? 'EXHIBITION' : d === '건축' ? 'ARCHITECTURE' : 'UNCLASSIFIED');
const dateLabel = (d: Date) => `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`;

function centroid(photos: readonly Photo[]): { lat: number; lng: number } | null {
  const pts = photos.map((p) => p.metadata.gps).filter((g): g is NonNullable<typeof g> => !!g);
  if (!pts.length) return null;
  return { lat: pts.reduce((s, g) => s + g.lat, 0) / pts.length, lng: pts.reduce((s, g) => s + g.lng, 0) / pts.length };
}

/** 지도에서 찾아 둔 동네 이름 (서울 종로구 원서동) */
export const regionOf = (book: Pick<Book, 'locationAddress'> | undefined): string | null => {
  const a = book?.locationAddress as { region?: unknown; source?: unknown } | null | undefined;
  const r = a?.region;
  if (typeof r !== 'string' || !r.trim()) return null;
  // 사진 GPS 가 아니라 이름으로 찾은 위치는 '추정'이라고 밝힌다
  return a?.source === 'kakao-place' ? `${r.trim()} (추정)` : r.trim();
};

/** 사진 옆 조사표 줄 (빈 줄은 뺀다) */
export function photoRows(photo: Photo, book: Book | undefined, artwork: ArtworkInfo | null): Array<[string, string]> {
  const gps = photo.metadata.gps;
  const camera = [[photo.metadata.make, photo.metadata.model].filter(Boolean).join(' '), photo.metadata.lensModel].filter(Boolean).join(' · ');
  const rows: Array<[string, string]> = [
    ['DATE', stamp(photo.capturedAt)],
    ['PLACE', [[book?.title, regionOf(book)].filter(Boolean).join(' · '), gps ? coordOf(gps.lat, gps.lng) : ''].filter(Boolean).join(' / ')],
    ['CAMERA', camera],
    ['TAGS', [...photo.tags, ...photo.extraTags].join(' · ')],
  ];
  if (artwork) {
    if (artwork.artist || artwork.work || artwork.year) {
      rows.push(['ARTIST', artwork.artist ?? ''], ['WORK', artwork.work ?? ''], ['YEAR', artwork.year ?? '']);
    } else rows.push(['CAPTION', artwork.raw]);
  }
  rows.push(['DETAIL', (photo.detailTags ?? []).join(' · ')]);
  rows.push(['NOTE', photo.description]);
  return rows.filter(([, v]) => v.trim() !== '');
}

/** 도판 캡션: 손으로 고친/AI 가 붙인 캡션 → 사진 제목 → 파일 이름 */
export const plateCaptionOf = (p: Photo) => p.plateCaption || p.title || p.filename;
const dateOnly = (at: string | null | undefined) => {
  const m = at && /^(\d{4})-(\d{2})-(\d{2})/.exec(at);
  return m ? `${m[1]}.${m[2]}.${m[3]}` : '—';
};

/** 서지 카드 2열 표 (빈 칸은 '미기재' — 짐작해서 채우지 않는다) */
export function ficheRows(book: Book, photos: readonly Photo[] = []): Array<[string, string]> {
  const d = book.dossier;
  const c = book.geo ?? centroid(photos);
  const where = [d?.location, regionOf(book), c ? coordOf(c.lat, c.lng) : ''].filter(Boolean).join(' / ');
  const or = (v: string | undefined | null) => (v && v.trim() ? v.trim() : '미기재');
  return [
    ['구조·물성', or(d?.structure)],
    ['공간·동선', or(d?.circulation)],
    ['소재지', or(where)],
    ['변형·사용흔적', or(d?.alteration)],
    ['채집 디테일', or(d?.details.join(' · '))],
    ['문헌철', `${photos.length || '—'}매 · ${book.visitYm ?? '연월 미기재'}`],
  ];
}

/** 라벨 상자에 넣을 키워드: 채집 칩 → 표준 태그 */
export const plateKeywords = (p: Photo) => ((p.detailTags ?? []).length ? p.detailTags : [...p.tags, ...p.extraTags]).slice(0, 6);

const isKorean = (cp: number) => (cp >= 0x1100 && cp <= 0x11ff) || (cp >= 0x3000 && cp <= 0x9fff) || (cp >= 0xac00 && cp <= 0xd7af) || (cp >= 0xff00 && cp <= 0xffef);

export async function buildSharePdf(input: ExportInput): Promise<ExportResult> {
  const now = input.now ?? new Date();
  const geo = pageGeometry(input.orientation);
  const { W, H, BODY_R, BOTTOM } = geo;
  /** 요약·밀착 인화의 글 너비 (도판 칸과는 따로) */
  const SLOT = { x: M, w: geo.contentW };
  const groups = groupByRecord(input.photos.map((e) => ({ ...e, bookId: e.photo.bookId })));
  const bookOf = (id: string) => input.books.get(id);
  const records = groups.length;
  const tracks = input.photos.length;
  const recordBooks = groups.map((g) => bookOf(g.bookId));
  const callOf = (b: Book | undefined) => b?.callNumber ?? '540.미분류';

  // ── 글꼴: 이 PDF 에 들어갈 글자만 ──
  const allText = [
    input.title,
    input.keywords.join(' '),
    'ARCHIVIST 건축답사 마이크로필름 서고 요약 초록 도판 필름 밀착 인화 문헌철 미기재 미분류 페이지 통합 분석 전 매 PORTRAIT LANDSCAPE',
    COPYRIGHT,
    ...recordBooks.map((b) => (b ? `${b.title} ${b.visitYm ?? ''} ${b.callNumber ?? ''} ${b.className ?? ''} ${ficheRows(b).map(([k, v]) => `${k} ${v}`).join(' ')} ${b.dossier?.abstract.join(' ') ?? ''}` : '')),
    ...input.photos.map((e) => `${plateCaptionOf(e.photo)} ${plateKeywords(e.photo).join(' ')}`),
  ].join('\n');
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(input.title);
  doc.setAuthor('EOJIN');
  doc.setCreator('ARCHIVIST');
  doc.setProducer('ARCHIVIST · FIELD ARCHIVE (local)');
  doc.setCreationDate(now);
  const bytes = await subsetFonts(allText);
  const F = {} as Record<FontRole, PDFFont>;
  for (const role of Object.keys(bytes) as FontRole[]) F[role] = await doc.embedFont(bytes[role].bytes, { subset: bytes[role].subset });
  const latinSet = new Set(F.sans.getCharacterSet());
  const courier = await doc.embedFont(StandardFonts.Courier);
  const courierBold = await doc.embedFont(StandardFonts.CourierBold);

  /** mono · monoBold = 타자기체 (청구기호·탭·날짜·좌표·도장) */
  type Weight = 'regular' | 'medium' | 'bold' | 'mono' | 'monoBold';
  const latinFont = (w: Weight) => (w === 'bold' ? F.sansBold : w === 'medium' ? F.sansMed : F.sans);
  const krFont = (w: Weight) => (w === 'regular' || w === 'mono' ? F.kr : F.krBold);
  /** 글자를 글꼴별 조각으로: 한글·없는 글자는 Noto Sans KR, 나머지는 Jost 또는 Courier */
  const runs = (s: string, w: Weight): Array<{ t: string; f: PDFFont }> => {
    const out: Array<{ t: string; f: PDFFont }> = [];
    const mono = w === 'mono' || w === 'monoBold';
    for (const ch of s.normalize('NFC')) {
      const cp = ch.codePointAt(0)!;
      const f = mono
        ? monoOk(cp)
          ? w === 'monoBold'
            ? courierBold
            : courier
          : krFont(w)
        : !isKorean(cp) && (latinSet.has(cp) || ch === ' ')
          ? latinFont(w)
          : krFont(w);
      const last = out[out.length - 1];
      if (last && last.f === f) last.t += ch;
      else out.push({ t: ch, f });
    }
    return out;
  };
  const width = (s: string, size: number, w: Weight = 'regular', spacing = 0) =>
    runs(s, w).reduce((sum, r) => sum + r.f.widthOfTextAtSize(r.t, size), 0) + spacing * Math.max(0, [...s].length - 1);
  /** 왼쪽 위 기준 좌표로 글자 찍기 */
  const text = (pg: PDFPage, s: string, x: number, y: number, size: number, color: Color, o: { w?: Weight; align?: 'left' | 'right'; spacing?: number } = {}) => {
    if (!s) return;
    const w = o.w ?? 'regular';
    let cx = o.align === 'right' ? x - width(s, size, w, o.spacing) : x;
    const baseY = H - y - size * 0.8;
    for (const r of runs(s, w)) {
      if (o.spacing) {
        for (const ch of r.t) {
          pg.drawText(ch, { x: cx, y: baseY, size, font: r.f, color });
          cx += r.f.widthOfTextAtSize(ch, size) + o.spacing;
        }
      } else {
        pg.drawText(r.t, { x: cx, y: baseY, size, font: r.f, color });
        cx += r.f.widthOfTextAtSize(r.t, size);
      }
    }
  };
  /** 낱말 단위 줄바꿈 (긴 낱말은 글자 단위), maxLines 넘으면 … */
  const wrap = (s: string, size: number, w: Weight, maxW: number, maxLines: number): string[] => {
    const lines: string[] = [];
    for (const para of s.replace(/\r/g, '').split('\n')) {
      let line = '';
      for (const word of para.split(/(\s+)/).filter((x) => x !== '')) {
        const next = line + word;
        if (width(next, size, w) <= maxW) {
          line = next;
          continue;
        }
        if (line.trim()) lines.push(line.trimEnd());
        line = '';
        let piece = '';
        for (const ch of word.trimStart()) {
          if (width(piece + ch, size, w) > maxW) {
            lines.push(piece);
            piece = '';
          }
          piece += ch;
        }
        line = piece;
      }
      if (line.trim()) lines.push(line.trimEnd());
    }
    if (lines.length <= maxLines) return lines;
    const out = lines.slice(0, maxLines);
    let last = out[maxLines - 1]!;
    while (last && width(`${last}…`, size, w) > maxW) last = last.slice(0, -1);
    out[maxLines - 1] = `${last}…`;
    return out;
  };
  const rect = (pg: PDFPage, x: number, y: number, w: number, h: number, o: { fill?: Color; stroke?: Color; lw?: number }) =>
    pg.drawRectangle({ x, y: H - y - h, width: w, height: h, color: o.fill, borderColor: o.stroke, borderWidth: o.stroke ? (o.lw ?? 1) : 0 });
  const hline = (pg: PDFPage, x1: number, x2: number, y: number, color: Color, lw = 0.5) => pg.drawLine({ start: { x: x1, y: H - y }, end: { x: x2, y: H - y }, thickness: lw, color });

  // ── 사진 (WebP 저장본 → JPEG, 칸에 꼭 맞게 가운데 잘라 채우기) ──
  const cache = new Map<string, PDFImage | null>();
  const coverImage = async (p: Photo, w: number, h: number, px: number): Promise<PDFImage | null> => {
    const key = `${p.id}:${Math.round(w)}x${Math.round(h)}:${px}`;
    if (cache.has(key)) return cache.get(key)!;
    let img: PDFImage | null = null;
    try {
      const jpg = await sharp(path.join(input.dataDir, p.objectKey))
        .rotate()
        .resize({ width: px, height: Math.round((px * h) / w), fit: 'cover', position: 'centre' })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: 84, mozjpeg: true })
        .toBuffer();
      img = await doc.embedJpg(jpg);
    } catch {
      img = null;
    }
    cache.set(key, img);
    return img;
  };

  // ── 서류철 머리: 계단식 색인 탭 + 펀치 구멍 (꼬리줄·쪽 번호는 다 만든 뒤에) ──
  /** 탭 하나: 모서리 0 사각형 + 타자기 글자 */
  const tab = (pg: PDFPage, x: number, base: number, label: string, o: { dark?: boolean; fill: Color }) => {
    const size = 8;
    const w = Math.max(58, width(label, size, 'monoBold') + 16);
    rect(pg, x, base - TAB_H, w, TAB_H + 0.6, { fill: o.dark ? INK : o.fill, stroke: INK, lw: 0.75 });
    text(pg, label, x + 8, base - TAB_H + 4, size, o.dark ? PAPER : INK, { w: 'monoBold' });
    return w;
  };
  /** 겹쳐 꽂힌 서류철 3장 — 뒤에서부터 그려서 앞 장이 뒤 장을 덮는다 */
  const head = (pg: PDFPage, t: { front: string; mid: string; back?: string; right?: string }) => {
    rect(pg, 0, 0, W, H, { fill: PAPER });
    const layers = [
      { base: STEPS[0], dx: 6, fill: FOLDER_BACK, label: t.back ?? 'ARCHIVIST', tabX: BODY_R - 6 - 150 },
      { base: STEPS[1], dx: 3, fill: FOLDER_MID, label: t.mid, tabX: BODY_L + 3 + 138 },
      { base: STEPS[2], dx: 0, fill: FOLDER, label: t.front, tabX: BODY_L + 10 },
    ];
    for (const [i, l] of layers.entries()) {
      rect(pg, BODY_L + l.dx, l.base, BODY_R - BODY_L - l.dx * 2 + l.dx, H - l.base - 8 - (2 - i) * 2, { fill: l.fill, stroke: INK, lw: 0.6 });
      tab(pg, l.tabX, l.base, l.label, { fill: l.fill, dark: i === 2 });
    }
    // 바인더 펀치 구멍 (은은하게)
    for (const f of [0.18, 0.5, 0.82]) {
      pg.drawCircle({ x: HOLE_X, y: H - H * f, size: 5.2, color: HOLE, borderColor: HOLE_EDGE, borderWidth: 0.5 });
    }
    if (t.right) text(pg, t.right, W - MR, STEPS[2] + 7, 7, SUB, { align: 'right', w: 'mono' });
    text(pg, `ARCHIVIST / ${dateLabel(now)}`, M, STEPS[2] + 7, 7, SUB, { w: 'mono' });
  };

  // ── ① 요약 페이지 ──
  {
    let pg = doc.addPage([W, H]);
    head(pg, { front: 'SUMMARY', mid: 'INDEX', right: `FILE ${pad(records)} / ${pad(tracks)} PL.` });
    let y = 58;
    text(pg, 'FIELD REFERENCE · A4 FILE FOLDER', M, y, 7.5, SUB, { w: 'mono' });
    y += 16;
    for (const line of wrap(input.title, 24, 'bold', SLOT.w, 2)) {
      text(pg, line, M, y, 24, INK, { w: 'bold' });
      y += 32;
    }
    const meta = [
      `PHOTOS ${pad(tracks)}`,
      `DOSSIERS ${pad(records)}`,
      `PERIOD ${periodOf(recordBooks.map((b) => b?.visitYm ?? null))}`,
      `A4 ${geo.orientation === 'landscape' ? 'LANDSCAPE' : 'PORTRAIT'} · 2 PLATES / PAGE`,
    ].join('   ·   ');
    text(pg, meta, M, y + 2, 7.5, INK2, { w: 'mono' });
    y += 16;
    if (input.keywords.length) {
      text(pg, input.keywords.map((k) => `#${k}`).join('  '), M, y, 8, SUB);
      y += 14;
    }
    hline(pg, M, W - MR, y + 4, INK, 1);
    y += 16;
    const newPage = () => {
      pg = doc.addPage([W, H]);
      head(pg, { front: 'SUMMARY', mid: 'INDEX', right: '계속 / CONT.' });
      y = 60;
    };
    for (const [gi, g] of groups.entries()) {
      const b = recordBooks[gi];
      const abs = b?.dossier?.abstract.filter(Boolean) ?? [];
      const rows = b ? ficheRows(b, g.photos.map((e) => e.photo)) : [];
      const colW = (SLOT.w - 24) / 2;
      const rowLines = rows.map(([, v]) => Math.min(3, wrap(v, 8, 'regular', colW - 70, 3).length));
      const half = Math.ceil(rows.length / 2);
      const tableH = Math.max(rowLines.slice(0, half).reduce((s, n) => s + n * 11 + 6, 0), rowLines.slice(half).reduce((s, n) => s + n * 11 + 6, 0));
      const need = 46 + Math.max(1, abs.length) * 15 + tableH + 14;
      if (y + need > BOTTOM && y > 60) newPage();
      text(pg, pad(gi + 1), M, y, 8, SUB, { w: 'mono' });
      text(pg, callOf(b), M + 22, y - 1, 11.5, INK, { w: 'monoBold' });
      text(pg, `${pad(g.photos.length)} PLATES · ${b?.visitYm ?? '연월 미기재'}`, W - MR, y + 1, 7.5, SUB, { align: 'right', w: 'mono' });
      y += 17;
      text(pg, wrap(b?.title ?? '', 14, 'bold', SLOT.w - 22, 1)[0] ?? '', M + 22, y, 14, INK, { w: 'bold' });
      y += 23;
      if (!abs.length) {
        text(pg, '— 통합 분석 전 (초록 미기재)', M + 22, y, 8.5, SUB);
        y += 15;
      }
      for (const [li, line] of abs.slice(0, 3).entries()) {
        const ls = wrap(line, 9, 'regular', SLOT.w - 40, 2);
        text(pg, `${li + 1}`, M + 22, y, 8, INK, { w: 'bold' });
        ls.forEach((l, k) => text(pg, l, M + 36, y + k * 12.5, 9, INK2));
        y += ls.length * 12.5 + 2.5;
      }
      y += 6;
      hline(pg, M + 22, W - MR, y, HAIR, 0.5);
      const drawRows = (list: Array<[string, string]>, x: number) => {
        let cy = y + 6;
        for (const [k, v] of list) {
          const ls = wrap(v, 8, 'regular', colW - 70, 3);
          text(pg, k, x, cy + 0.5, 7, SUB, { w: 'mono' });
          ls.forEach((l, i) => text(pg, l, x + 66, cy + i * 11, 8, v === '미기재' ? SUB : INK2));
          cy += ls.length * 11 + 6;
        }
        return cy;
      };
      const y1 = drawRows(rows.slice(0, half), M + 22);
      const y2 = drawRows(rows.slice(half), M + 22 + colW + 12);
      y = Math.max(y1, y2) + 6;
      hline(pg, M, W - MR, y, LINE, 0.5);
      y += 16;
    }
  }

  // ── ② 도판 페이지: 한 장 = A4 의 절반 ──
  /** 사진 칸 위에 라벨 상자 (흰 바탕 · 1pt 검은 테두리) — 왼쪽 위 */
  const labelBox = (pg: PDFPage, x: number, y: number, maxW: number, call: string, no: string, caption: string, keywords: string[]) => {
    const P = 7;
    const inner = maxW - P * 2;
    const head1 = `${call}   ${no}`;
    const capLines = caption ? wrap(caption, 9.5, 'bold', inner, 2) : [];
    const kwLines = keywords.length ? wrap(keywords.map((k) => `#${k}`).join('  '), 7.5, 'regular', inner, 2) : [];
    const contentW = Math.max(width(head1, 8.5, 'monoBold'), ...capLines.map((l) => width(l, 9.5, 'bold')), ...kwLines.map((l) => width(l, 7.5)));
    const bw = Math.min(maxW, contentW + P * 2);
    const bh = P + 10 + (capLines.length ? 4 + capLines.length * 12.5 : 0) + (kwLines.length ? 3 + kwLines.length * 10.5 : 0) + P - 2;
    rect(pg, x, y, bw, bh, { fill: grey(255), stroke: INK, lw: 1 });
    let cy = y + P;
    text(pg, head1, x + P, cy, 8.5, INK, { w: 'monoBold' });
    cy += 14;
    for (const l of capLines) {
      text(pg, l, x + P, cy, 9.5, INK, { w: 'bold' });
      cy += 12.5;
    }
    if (kwLines.length) cy += 3;
    for (const l of kwLines) {
      text(pg, l, x + P, cy, 7.5, INK2);
      cy += 10.5;
    }
    return { w: bw, h: bh };
  };
  /** 저작권 — 오른쪽 아래 (라벨 상자와 맞은편이라 겹치지 않는다) */
  const copyright = (pg: PDFPage, right: number, bottom: number) => {
    const size = 6.5;
    const tw = width(COPYRIGHT, size, 'medium', 0.2);
    const bw = tw + 10;
    const bh = size + 8;
    rect(pg, right - bw, bottom - bh, bw, bh, { fill: grey(255), stroke: INK, lw: 0.75 });
    text(pg, COPYRIGHT, right - bw + 5, bottom - bh + 4, size, INK, { w: 'medium', spacing: 0.2 });
  };

  const plates: Array<{ e: ExportPhoto; gi: number; idx: number }> = groups.flatMap((g, gi) => g.photos.map((e, idx) => ({ e, gi, idx })));
  for (const pair of chunk(plates, 2)) {
    const pg = doc.addPage([W, H]);
    const first = recordBooks[pair[0]!.gi];
    const calls = [...new Set(pair.map((p) => callOf(recordBooks[p.gi])))];
    head(pg, { front: callOf(first), mid: first?.className ? `${CLASS_PREFIX}.${first.className}` : 'PLATES', right: `${calls.join(' / ')} · PL.${pair.map((p) => pad(p.idx + 1)).join('–')}` });
    for (const [k, { e, gi, idx }] of pair.entries()) {
      const { x, y, w: sw, h: sh } = geo.plates[k]!;
      rect(pg, x, y, sw, sh, { fill: PANEL });
      const img = await coverImage(e.photo, sw, sh, 1800);
      if (img) pg.drawImage(img, { x, y: H - y - sh, width: sw, height: sh });
      else text(pg, 'IMAGE NOT FOUND', x + sw / 2, y + sh / 2, 8, SUB, { align: 'right' });
      rect(pg, x, y, sw, sh, { stroke: INK, lw: 0.5 });
      labelBox(pg, x + 10, y + 10, Math.min(320, sw * 0.62), callOf(recordBooks[gi]), `PL.${pad(idx + 1)}`, plateCaptionOf(e.photo), plateKeywords(e.photo));
      copyright(pg, x + sw - 10, y + sh - 10);
    }
  }

  // ── ③ 필름 밀착 인화 (#141414 · A1, A2 …) ──
  {
    const cols = geo.filmCols;
    const pad2 = 14;
    const gx = 8;
    const fy = 74;
    const cellW = (SLOT.w - pad2 * 2 - gx * (cols - 1)) / cols;
    const cellH = cellW * 0.75;
    const rowH = cellH + 24;
    const rowsPerPage = Math.max(1, Math.floor((BOTTOM - fy - pad2 * 2 + 6) / rowH));
    const perPage = rowsPerPage * cols;
    const sheets = chunk(plates, perPage);
    for (const [si, sheet] of sheets.entries()) {
      const pg = doc.addPage([W, H]);
      head(pg, { front: 'FILM SHEET', mid: 'CONTACT', right: `${pad(tracks)} FRAMES · ${pad(records)} DOSSIERS` });
      text(pg, `FILM SHEET${sheets.length > 1 ? ` ${si + 1} / ${sheets.length}` : ''} / 밀착 인화`, M, 54, 12, INK, { w: 'monoBold' });
      const rowsHere = Math.ceil(sheet.length / cols);
      const fh = pad2 * 2 + rowsHere * rowH - 6;
      rect(pg, M, fy, SLOT.w, fh, { fill: FILM });
      for (const [k, { e, gi, idx }] of sheet.entries()) {
        const r = Math.floor(k / cols);
        const c = k % cols;
        const cx = M + pad2 + c * (cellW + gx);
        const cy = fy + pad2 + r * rowH;
        rect(pg, cx, cy, cellW, cellH, { fill: FILM_EDGE });
        const img = await coverImage(e.photo, cellW, cellH, 480);
        if (img) pg.drawImage(img, { x: cx, y: H - cy - cellH, width: cellW, height: cellH });
        const coord = `${String.fromCharCode(65 + ((si * rowsPerPage + r) % 26))}${c + 1}`;
        rect(pg, cx, cy + cellH - 11, width(coord, 6.5, 'monoBold') + 8, 11, { fill: FILM });
        text(pg, coord, cx + 4, cy + cellH - 9, 6.5, PAPER, { w: 'monoBold' });
        text(pg, wrap(`${callOf(recordBooks[gi])} · ${pad(idx + 1)}`, 5.8, 'mono', cellW, 1)[0] ?? '', cx, cy + cellH + 4, 5.8, FILM_SUB, { w: 'mono' });
        text(pg, wrap(plateCaptionOf(e.photo), 6, 'regular', cellW, 1)[0] ?? '', cx, cy + cellH + 12, 6, PAPER);
      }
    }
  }

  // ── 꼬리줄 · 쪽 번호 ──
  const pages = doc.getPages();
  const footTitle = wrap(input.title, 6.5, 'regular', SLOT.w - 120, 1)[0] ?? '';
  pages.forEach((pg, i) => {
    text(pg, footTitle, M, H - 21, 6.5, SUB);
    text(pg, `PAGE ${pad(i + 1)} / ${pad(pages.length)}`, W - MR, H - 21, 7, SUB, { align: 'right', w: 'mono' });
  });

  const pdf = await doc.save();
  return { pdf, pages: pages.length, records, tracks };
}
