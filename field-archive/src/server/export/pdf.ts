/**
 * 열람·복사함 PDF — 표지(사진 더미) → (2곳 이상이면) 차례 → [마이크로피시 서지 카드 → 도판 페이지] × 문헌철.
 * A4 세로, 밝은 종이(기본) 또는 어두운 판. 사진은 저장본(WebP)을 JPEG 로 줄여 넣는다.
 */
import path from 'node:path';
import fontkit from '@pdf-lib/fontkit';
import { type Color, degrees, PDFDocument, type PDFFont, type PDFImage, type PDFPage, rgb } from 'pdf-lib';
import sharp from 'sharp';
import type { Book } from '../db/repo/books';
import type { Photo } from '../db/repo/photos';
import { type FontRole, subsetFonts } from './fonts';
import { type ArtworkInfo, groupByRecord, groupStartPages, type PdfTheme, type PerPage, periodOf, planPages } from './layout';

export interface ExportPhoto {
  photo: Photo;
  /** 짝 지어진 작품 캡션 (작가·작품명·연도) */
  artwork: ArtworkInfo | null;
}

export interface ExportInput {
  title: string;
  keywords: string[];
  perPage: PerPage;
  theme: PdfTheme;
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

// ── 크기 (pt) ──
const W = 595.28;
const H = 841.89;
const M = 40;
const CW = W - M * 2;
const TOP = 56; // 머리줄 아래
const BOTTOM = H - 44; // 꼬리줄 위

const hex = (h: string) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
interface Palette {
  bg: Color;
  ink: Color;
  sub: Color;
  faint: Color;
  line: Color;
  panel: Color;
  signal: Color;
  cobalt: Color;
}
const PALETTES: Record<PdfTheme, Palette> = {
  light: { bg: hex('#F4F1EA'), ink: hex('#24221F'), sub: hex('#6E675C'), faint: hex('#A69F93'), line: hex('#CFC8BA'), panel: hex('#E7E2D7'), signal: hex('#F23920'), cobalt: hex('#145BE8') },
  dark: { bg: hex('#24221F'), ink: hex('#EBE6DC'), sub: hex('#A69F93'), faint: hex('#6E675C'), line: hex('#4E4A42'), panel: hex('#2F2C28'), signal: hex('#F23920'), cobalt: hex('#367BFF') },
};
/** 마이크로피시 카드: 밝은 서지 띠 · 필름 바탕 (판 색과 상관없이 같은 색) */
const FICHE = { band: hex('#F4F1EA'), bandInk: hex('#24221F'), bandSub: hex('#6E675C'), film: hex('#151412'), filmEdge: hex('#23211E'), filmHole: hex('#211F1C'), filmInk: hex('#EBE6DC'), filmSub: hex('#A69F93') };
/** PDF 에 늘 찍히는 한글 머리말 (글꼴 잘라 넣기용) */
const FIXED_KR = 'ARCHIVIST · 건축답사 마이크로필름 서고 청구기호 문헌명 접수일 분류 미분류 3줄 초록 구조·물성 공간·동선 변형·사용흔적 소재지 채집 디테일 도판 음성 원문 필름 미기재 열람·복사함 문헌철 통합 분석 전 연월 매 다음 페이지 — + / 0123456789';
const WHITE = rgb(1, 1, 1);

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
  const c = centroid(photos);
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

export async function buildSharePdf(input: ExportInput): Promise<ExportResult> {
  const now = input.now ?? new Date();
  const C = PALETTES[input.theme];
  const groups = groupByRecord(input.photos.map((e) => ({ ...e, bookId: e.photo.bookId })));
  const plan = planPages(groups, input.perPage);
  const starts = groupStartPages(plan);
  const total = plan.length;
  const bookOf = (id: string) => input.books.get(id);
  const groupTitle = (gi: number) => bookOf(groups[gi]!.bookId)?.title ?? 'PROJECT';

  // ── 글꼴: 이 PDF 에 들어갈 글자만 ──
  const allText = [
    input.title,
    input.keywords.join(' '),
    FIXED_KR,
    ...[...input.books.values()].map((b) => `${b.title} ${b.visitYm ?? ''} ${b.callNumber ?? ''} ${b.className ?? ''} ${b.createdAt} ${ficheRows(b).map(([, v]) => v).join(' ')} ${b.dossier?.abstract.join(' ') ?? ''}`),
    ...input.photos.map((e) => `${e.photo.title} ${e.photo.plateCaption} ${e.photo.filename} ${photoRows(e.photo, bookOf(e.photo.bookId), e.artwork).map(([, v]) => v).join(' ')}`),
  ].join('\n');
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(input.title);
  doc.setCreator('ARCHIVIST');
  doc.setProducer('ARCHIVIST · FIELD ARCHIVE (local)');
  doc.setCreationDate(now);
  const bytes = await subsetFonts(allText);
  const fonts = {} as Record<FontRole, PDFFont>;
  for (const role of Object.keys(bytes) as FontRole[]) fonts[role] = await doc.embedFont(bytes[role].bytes, { subset: bytes[role].subset });
  const charsets = new Map<PDFFont, Set<number>>();
  const has = (f: PDFFont, text: string) => {
    let set = charsets.get(f);
    if (!set) charsets.set(f, (set = new Set(f.getCharacterSet())));
    for (const ch of text) if (ch !== ' ' && !set.has(ch.codePointAt(0)!)) return false;
    return true;
  };
  /** 영문 글꼴에 없는 글자(한글 등)가 있으면 한글 글꼴로 */
  const pick = (f: PDFFont, text: string) => (has(f, text) ? f : f === fonts.monoBold || f === fonts.display ? fonts.krBold : fonts.kr);

  // ── 그리기 도우미 (왼쪽 위 기준 좌표) ──
  const text = (pg: PDFPage, s: string, x: number, y: number, size: number, font: PDFFont, color: Color, opts: { align?: 'left' | 'right'; spacing?: number } = {}) => {
    if (!s) return;
    const f = pick(font, s);
    const w = f.widthOfTextAtSize(s, size) + (opts.spacing ?? 0) * Math.max(0, [...s].length - 1);
    const x0 = opts.align === 'right' ? x - w : x;
    if (opts.spacing) {
      let cx = x0;
      for (const ch of s) {
        const cf = pick(font, ch);
        pg.drawText(ch, { x: cx, y: H - y - size * 0.78, size, font: cf, color });
        cx += cf.widthOfTextAtSize(ch, size) + opts.spacing;
      }
      return;
    }
    pg.drawText(s, { x: x0, y: H - y - size * 0.78, size, font: f, color });
  };
  const width = (s: string, size: number, font: PDFFont) => pick(font, s).widthOfTextAtSize(s, size);
  /** 낱말 단위로 줄바꿈, 너무 긴 낱말은 글자 단위. maxLines 를 넘으면 … */
  const wrap = (s: string, size: number, font: PDFFont, maxW: number, maxLines: number): string[] => {
    const lines: string[] = [];
    for (const para of s.replace(/\r/g, '').split('\n')) {
      let line = '';
      for (const word of para.split(/(\s+)/).filter((w) => w !== '')) {
        const next = line + word;
        if (width(next, size, font) <= maxW) {
          line = next;
          continue;
        }
        if (line.trim()) lines.push(line.trimEnd());
        line = '';
        let piece = '';
        for (const ch of word.trimStart()) {
          if (width(piece + ch, size, font) > maxW) {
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
    while (last && width(`${last}…`, size, font) > maxW) last = last.slice(0, -1);
    out[maxLines - 1] = `${last}…`;
    return out;
  };
  const rect = (pg: PDFPage, x: number, y: number, w: number, h: number, o: { fill?: Color; stroke?: Color; lw?: number }) =>
    pg.drawRectangle({ x, y: H - y - h, width: w, height: h, color: o.fill, borderColor: o.stroke, borderWidth: o.stroke ? (o.lw ?? 0.6) : 0 });
  const hline = (pg: PDFPage, x1: number, x2: number, y: number, color: Color, lw = 0.5) => pg.drawLine({ start: { x: x1, y: H - y }, end: { x: x2, y: H - y }, thickness: lw, color });
  const brackets = (pg: PDFPage, x: number, y: number, w: number, h: number, color: Color, len = 10, lw = 0.9) => {
    const L = (x1: number, y1: number, x2: number, y2: number) => pg.drawLine({ start: { x: x1, y: H - y1 }, end: { x: x2, y: H - y2 }, thickness: lw, color });
    L(x, y, x + len, y), L(x, y, x, y + len);
    L(x + w, y, x + w - len, y), L(x + w, y, x + w, y + len);
    L(x, y + h, x + len, y + h), L(x, y + h, x, y + h - len);
    L(x + w, y + h, x + w - len, y + h), L(x + w, y + h, x + w, y + h - len);
  };

  // ── 사진 (WebP 저장본 → JPEG) ──
  const cache = new Map<string, PDFImage>();
  const image = async (p: Photo, maxPx: number, crop?: { w: number; h: number }): Promise<PDFImage | null> => {
    const key = `${p.id}:${maxPx}:${crop ? `${crop.w}x${crop.h}` : ''}`;
    const hit = cache.get(key);
    if (hit) return hit;
    try {
      const src = sharp(path.join(input.dataDir, p.objectKey)).rotate();
      const resized = crop
        ? src.resize({ width: Math.round(maxPx), height: Math.round((maxPx * crop.h) / crop.w), fit: 'cover', position: 'attention' })
        : src.resize({ width: maxPx, height: maxPx, fit: 'inside', withoutEnlargement: true });
      const jpg = await resized.flatten({ background: '#ffffff' }).jpeg({ quality: 80, mozjpeg: true }).toBuffer();
      const img = await doc.embedJpg(jpg);
      cache.set(key, img);
      return img;
    } catch {
      return null;
    }
  };
  /** 상자 안에 비율 그대로 (가운데) + 모서리 꺾쇠 */
  const photoIn = async (pg: PDFPage, p: Photo, x: number, y: number, w: number, h: number, maxPx: number) => {
    rect(pg, x, y, w, h, { fill: C.panel });
    const img = await image(p, maxPx);
    if (!img) {
      text(pg, 'IMAGE NOT FOUND', x + w / 2 - 40, y + h / 2, 7, fonts.mono, C.faint);
      return;
    }
    const s = Math.min(w / img.width, h / img.height);
    const iw = img.width * s;
    const ih = img.height * s;
    const ix = x + (w - iw) / 2;
    const iy = y + (h - ih) / 2;
    pg.drawImage(img, { x: ix, y: H - iy - ih, width: iw, height: ih });
    brackets(pg, ix - 3, iy - 3, iw + 6, ih + 6, C.ink, 8, 0.7);
  };

  // ── 머리줄·꼬리줄 ──
  const chrome = (pg: PDFPage, n: number, right: string) => {
    rect(pg, 0, 0, W, H, { fill: C.bg });
    text(pg, 'ARCHIVIST', M, 22, 7, fonts.display, C.ink, { spacing: 0.6 });
    text(pg, '건축답사 마이크로필름 서고', M + 62, 21.5, 7, fonts.kr, C.sub);
    text(pg, right, W - M, 23, 6.5, fonts.mono, C.sub, { align: 'right', spacing: 0.4 });
    hline(pg, M, W - M, 36, C.line);
    hline(pg, M, W - M, H - 30, C.line);
    const t = wrap(input.title, 6.5, fonts.kr, CW - 120, 1)[0] ?? '';
    text(pg, t, M, H - 24, 6.5, fonts.kr, C.sub);
    text(pg, `PAGE ${pad(n)} / ${pad(total)}`, W - M, H - 24, 6.5, fonts.mono, C.sub, { align: 'right', spacing: 0.4 });
    pg.drawRectangle({ x: M, y: H - 36 - 1.2, width: 18, height: 1.2, color: C.signal });
  };
  /** 키 | 값 표. 돌려주는 값 = 다음 y */
  const table = (pg: PDFPage, rows: Array<[string, string]>, x: number, y: number, w: number, o: { keyW: number; size: number; maxLines: (k: string) => number; bottom: number }) => {
    let cy = y;
    for (const [k, v] of rows) {
      const lh = o.size * 1.45;
      const lines = wrap(v, o.size, fonts.kr, w - o.keyW - 8, o.maxLines(k));
      const h = Math.max(lines.length, 1) * lh + 7;
      if (cy + h > o.bottom) break;
      text(pg, k, x, cy + 4.5, o.size - 1.5, fonts.mono, k === 'ARTIST' || k === 'WORK' || k === 'YEAR' || k === 'CAPTION' ? C.signal : C.sub, { spacing: 0.5 });
      lines.forEach((l, i) => text(pg, l, x + o.keyW + 8, cy + 3.5 + i * lh, o.size, fonts.kr, C.ink));
      pg.drawLine({ start: { x: x + o.keyW, y: H - cy - 1 }, end: { x: x + o.keyW, y: H - cy - h + 1 }, thickness: 0.4, color: C.line });
      hline(pg, x, x + w, cy + h, C.line, 0.4);
      cy += h;
    }
    return cy;
  };

  const records = groups.length;
  const tracks = input.photos.length;
  const recordBooks = groups.map((g) => bookOf(g.bookId));
  const pageRight = (gi: number) => (records > 1 ? `PRJ ${pad(gi + 1)} / ${pad(records)} · ${groupTitle(gi)}` : groupTitle(gi));

  for (let i = 0; i < plan.length; i++) {
    const item = plan[i]!;
    const pg = doc.addPage([W, H]);
    const n = i + 1;

    if (item.kind === 'cover') {
      chrome(pg, n, `SHARED REFERENCE / ${dateLabel(now)}`);
      // 사진 더미: 표지 사진 뒤로 인화지 두 장이 비뚤게 겹쳐 있고, 스캔 조준선이 표지를 겨눈다
      const J = 300;
      const jx = M;
      const jy = 70;
      const paper = input.theme === 'dark' ? hex('#393530') : hex('#E7E2D7');
      const edge = input.theme === 'dark' ? C.faint : hex('#B9B2A2');
      for (const [dx, dy, deg] of [
        [34, 14, -7],
        [18, 6, 4],
      ] as const) {
        pg.drawRectangle({ x: jx + dx, y: H - jy - J + dy, width: J, height: J, color: paper, borderColor: edge, borderWidth: 0.6, rotate: degrees(deg) });
      }
      // 오른쪽 스캔 표: 다홍 태그 + 장 수
      const tx = jx + J + 46;
      rect(pg, tx, jy + 18, 76, 22, { fill: C.signal });
      text(pg, 'SCAN', tx + 8, jy + 33, 8, fonts.display, WHITE, { spacing: 0.6 });
      text(pg, `${pad(tracks)} PHOTOS`, tx, jy + 58, 7, fonts.mono, C.sub, { spacing: 0.5 });
      text(pg, `${pad(records)} PROJECTS`, tx, jy + 72, 7, fonts.mono, C.sub, { spacing: 0.5 });
      const first = input.photos[0]?.photo;
      rect(pg, jx, jy, J, J, { fill: hex('#2F2C28') });
      const cover = first ? await image(first, 1400, { w: 1, h: 1 }) : null;
      if (cover) pg.drawImage(cover, { x: jx, y: H - jy - J, width: J, height: J });
      rect(pg, jx, jy, J, J, { stroke: C.ink, lw: 0.6 });
      brackets(pg, jx + 8, jy + 8, J - 16, J - 16, WHITE, 12, 0.9);
      rect(pg, jx + 8, jy + J - 40, J - 16, 32, { fill: hex('#24221F') });
      text(pg, 'ARCHIVIST / 열람·복사함', jx + 16, jy + J - 33, 6, fonts.mono, hex('#A69F93'), { spacing: 0.5 });
      text(pg, `PHOTOS ${pad(tracks)} · PROJECTS ${pad(records)}`, jx + 16, jy + J - 22, 7.5, fonts.display, WHITE, { spacing: 0.4 });
      text(pg, dateLabel(now), jx + J - 16, jy + J - 22, 7.5, fonts.display, WHITE, { align: 'right' });
      // 아래: 제목 · 표
      let y = jy + J + 46;
      text(pg, 'SHARE / FIELD REFERENCE', M, y, 7, fonts.mono, C.signal, { spacing: 0.8 });
      y += 16;
      for (const line of wrap(input.title, 24, fonts.krBold, CW, 3)) {
        text(pg, line, M, y, 24, fonts.krBold, C.ink);
        y += 32;
      }
      y += 10;
      hline(pg, M, W - M, y, C.ink, 0.8);
      const places = recordBooks.map((b) => b?.title ?? '').filter(Boolean);
      table(
        pg,
        [
          ['KEYWORDS', input.keywords.join(' · ')],
          ['PLACES', places.join(' · ')],
          ['PERIOD', periodOf(recordBooks.map((b) => b?.visitYm ?? null))],
          ['PHOTOS', `${pad(tracks)} PHOTOS / ${pad(records)} PROJECTS / ${pad(total)} PAGES`],
          ['LAYOUT', `${input.perPage} PER PAGE / A4`],
          ['GENERATED', `${dateLabel(now)} ${pad(now.getHours())}:${pad(now.getMinutes())} / LOCAL ARCHIVE`],
        ].filter(([, v]) => v) as Array<[string, string]>,
        M,
        y,
        CW,
        { keyW: 84, size: 9, maxLines: (k) => (k === 'PLACES' ? 3 : 2), bottom: BOTTOM },
      );
      continue;
    }

    if (item.kind === 'contents') {
      chrome(pg, n, 'CONTENTS');
      text(pg, 'INDEX / PROJECTS', M, 62, 7, fonts.mono, C.signal, { spacing: 0.8 });
      text(pg, 'CONTENTS', M, 76, 26, fonts.display, C.ink, { spacing: 1 });
      text(pg, `${pad(records)} PROJECTS · ${pad(tracks)} PHOTOS`, W - M, 90, 7, fonts.mono, C.sub, { align: 'right', spacing: 0.5 });
      let y = 128;
      hline(pg, M, W - M, y, C.ink, 0.8);
      for (let gi = 0; gi < groups.length; gi++) {
        const b = recordBooks[gi];
        const g = groups[gi]!;
        const rowH = 58;
        if (y + rowH > BOTTOM) break;
        text(pg, pad(gi + 1), M, y + 14, 20, fonts.display, C.signal);
        const thumb = await image(g.photos[0]!.photo, 300, { w: 1, h: 1 });
        if (thumb) pg.drawImage(thumb, { x: M + 46, y: H - y - 8 - 42, width: 42, height: 42 });
        text(pg, wrap(b?.title ?? '', 13, fonts.krBold, CW - 200, 1)[0] ?? '', M + 100, y + 13, 13, fonts.krBold, C.ink);
        text(pg, `${b?.visitYm ?? 'UNDATED'} / ${domainWord(b?.category)} / ${pad(g.photos.length)} PHOTOS`, M + 100, y + 34, 7, fonts.mono, C.sub, { spacing: 0.4 });
        text(pg, `P. ${pad(starts[gi] ?? 0)}`, W - M, y + 18, 11, fonts.display, C.ink, { align: 'right' });
        y += rowH;
        hline(pg, M, W - M, y, C.line);
      }
      continue;
    }

    const gi = item.group;
    const g = groups[gi]!;
    const book = recordBooks[gi];

    if (item.kind === 'divider') {
      // ── 마이크로피시 서지 카드 ──
      chrome(pg, n, `문헌철 ${pad(gi + 1)} / ${pad(records)}`);
      const call = book?.callNumber ?? '540.미분류';
      // ① 밝은 서지 띠
      const bandY = 48;
      const bandH = 74;
      rect(pg, M, bandY, CW, bandH, { fill: FICHE.band }); // 테두리 없이 밝은 종이 띠만
      rect(pg, M, bandY, 3, bandH, { fill: C.signal });
      text(pg, call, M + 16, bandY + 12, 12, fonts.monoBold, C.signal, { spacing: 0.6 });
      text(pg, wrap(book?.title ?? '', 19, fonts.krBold, CW - 170, 1)[0] ?? '', M + 16, bandY + 34, 19, fonts.krBold, FICHE.bandInk);
      text(pg, '접수일', W - M - 14, bandY + 12, 7, fonts.kr, FICHE.bandSub, { align: 'right' });
      text(pg, dateOnly(book?.createdAt), W - M - 14, bandY + 24, 11, fonts.monoBold, FICHE.bandInk, { align: 'right', spacing: 0.4 });
      text(pg, '1 / 1', W - M - 14, bandY + 50, 11, fonts.monoBold, FICHE.bandInk, { align: 'right', spacing: 0.6 });
      text(pg, book?.className ? `분류 540.${book.className}` : '분류 미기재', M + 16, bandY + bandH - 15, 7, fonts.kr, FICHE.bandSub);
      // 눈금 (띠 아래쪽 가장자리)
      for (let tx = M + 10; tx < W - M - 4; tx += 12) pg.drawLine({ start: { x: tx, y: H - bandY - bandH }, end: { x: tx, y: H - bandY - bandH + (((tx - M - 10) / 12) % 5 === 0 ? 6 : 3) }, thickness: 0.5, color: FICHE.bandSub });

      // ② 2열 서지 초록표
      let y = bandY + bandH + 14;
      text(pg, '3줄 초록', M, y, 7.5, fonts.krBold, C.signal);
      const abs = book?.dossier?.abstract.filter(Boolean) ?? [];
      let ay = y + 13;
      if (!abs.length) {
        text(pg, '— 통합 분석 전 (미기재)', M, ay, 9, fonts.kr, C.faint);
        ay += 14;
      }
      for (const [li, line] of abs.slice(0, 3).entries()) {
        const ls = wrap(line, 9, fonts.kr, CW - 18, 2);
        text(pg, `${li + 1}`, M, ay, 9, fonts.monoBold, C.signal);
        ls.forEach((l, k) => text(pg, l, M + 14, ay + k * 13, 9, fonts.kr, C.ink));
        ay += ls.length * 13 + 3;
      }
      y = ay + 4;
      hline(pg, M, W - M, y, C.ink, 0.8);
      const colW = (CW - 18) / 2;
      const rows = book ? ficheRows(book, g.photos.map((e) => e.photo)) : [];
      const half = Math.ceil(rows.length / 2);
      const tOpt = { keyW: 58, size: 8, maxLines: (k: string) => (k === '채집 디테일' ? 4 : 3), bottom: 470 };
      const y1 = table(pg, rows.slice(0, half), M, y, colW, tOpt);
      const y2 = table(pg, rows.slice(half), M + colW + 18, y, colW, tOpt);
      pg.drawLine({ start: { x: M + colW + 9, y: H - y }, end: { x: M + colW + 9, y: H - Math.max(y1, y2) }, thickness: 0.4, color: C.line });

      // ③ 필름 바탕 + 도판 격자 — 4장 이하 2×2, 그보다 많으면 3열. 필름 높이는 실제 줄 수에 꼭 맞춘다
      const fy = Math.min(Math.max(y1, y2) + 16, 480);
      const plates = g.photos.slice(0, 12);
      const cols = plates.length <= 4 ? 2 : 3;
      const rowsN = Math.max(1, Math.ceil(plates.length / cols));
      const gx = 10;
      const gy = 10;
      const padX = 14;
      const headH = 22; // 필름 위 작은 글줄
      const capH = 14;
      const cellW = (CW - padX * 2 - gx * (cols - 1)) / cols;
      const room = BOTTOM - fy - headH - 14 - (rowsN - 1) * gy;
      const imgH = Math.min(cellW * 0.66, room / rowsN - capH);
      const fh = headH + rowsN * (imgH + capH) + (rowsN - 1) * gy + 14;
      rect(pg, M, fy, CW, fh, { fill: FICHE.film });
      // 희미한 필름 구멍 (위·아래 가장자리)
      for (let hx = M + 10; hx < W - M - 10; hx += 16) {
        rect(pg, hx, fy + 3, 6, 2.5, { fill: FICHE.filmHole });
        rect(pg, hx, fy + fh - 5.5, 6, 2.5, { fill: FICHE.filmHole });
      }
      text(pg, `${call} · 도판 ${pad(g.photos.length)}매`, M + padX, fy + 9, 6.5, fonts.mono, FICHE.filmSub, { spacing: 0.4 });
      for (let k = 0; k < plates.length; k++) {
        const p = plates[k]!.photo;
        const cx = M + padX + (k % cols) * (cellW + gx);
        const cy = fy + headH + Math.floor(k / cols) * (imgH + capH + gy);
        const img = await image(p, 900, { w: cellW, h: imgH });
        rect(pg, cx, cy, cellW, imgH, { fill: FICHE.filmEdge });
        if (img) pg.drawImage(img, { x: cx, y: H - cy - imgH, width: cellW, height: imgH });
        const cap = wrap(`도판 ${pad(k + 1)} · ${plateCaptionOf(p)}`, 7, fonts.kr, cellW, 1)[0] ?? '';
        text(pg, cap, cx, cy + imgH + 3.5, 7, fonts.kr, FICHE.filmInk);
      }
      if (g.photos.length > plates.length) text(pg, `+ ${g.photos.length - plates.length}매 다음 페이지`, W - M - padX, fy + 9, 6.5, fonts.kr, FICHE.filmSub, { align: 'right' });
      continue;
    }

    // ── 사진 페이지 ──
    chrome(pg, n, pageRight(gi));
    const per = input.perPage;
    const heading = (e: ExportPhoto, idx: number, x: number, y: number, w: number, size: number) => {
      text(pg, `도판 ${pad(idx + 1)}`, x, y, size * 0.62, fonts.krBold, C.signal, { spacing: 0.4 });
      const title = plateCaptionOf(e.photo);
      const lines = wrap(title, size, fonts.krBold, w, 2);
      lines.forEach((l, li) => text(pg, l, x, y + size * 0.95 + li * size * 1.3, size, fonts.krBold, C.ink));
      return y + size * 0.95 + lines.length * size * 1.3 + 6;
    };
    const rowsOf = (e: ExportPhoto) => photoRows(e.photo, bookOf(e.photo.bookId), e.artwork);

    if (per === 1) {
      const e = item.photos[0]!;
      const imgH = 452;
      await photoIn(pg, e.photo, M, TOP, CW, imgH, 1800);
      const y = heading(e, item.first, M, TOP + imgH + 16, CW, 15);
      hline(pg, M, W - M, y, C.ink, 0.8);
      table(pg, rowsOf(e), M, y, CW, { keyW: 70, size: 8.5, maxLines: (k) => (k === 'NOTE' ? 5 : k === 'TAGS' ? 2 : 1), bottom: BOTTOM });
    } else if (per === 2) {
      const slotH = (BOTTOM - TOP - 14) / 2;
      for (let k = 0; k < item.photos.length; k++) {
        const e = item.photos[k]!;
        const y0 = TOP + k * (slotH + 14);
        const imgW = 306;
        await photoIn(pg, e.photo, M, y0, imgW, slotH, 1400);
        const tx = M + imgW + 16;
        const tw = CW - imgW - 16;
        const y = heading(e, item.first + k, tx, y0 + 2, tw, 12);
        hline(pg, tx, tx + tw, y, C.ink, 0.8);
        table(pg, rowsOf(e), tx, y, tw, { keyW: 46, size: 7.5, maxLines: (kk) => (kk === 'NOTE' ? 6 : kk === 'TAGS' || kk === 'WORK' || kk === 'PLACE' || kk === 'CAPTION' ? 3 : 2), bottom: y0 + slotH });
        if (k === 0 && item.photos.length > 1) hline(pg, M, W - M, y0 + slotH + 7, C.line, 0.4);
      }
    } else {
      const gap = 16;
      const sw = (CW - gap) / 2;
      const sh = (BOTTOM - TOP - gap) / 2;
      for (let k = 0; k < item.photos.length; k++) {
        const e = item.photos[k]!;
        const x0 = M + (k % 2) * (sw + gap);
        const y0 = TOP + Math.floor(k / 2) * (sh + gap);
        const imgH = 206;
        await photoIn(pg, e.photo, x0, y0, sw, imgH, 1000);
        const y = heading(e, item.first + k, x0, y0 + imgH + 9, sw, 9);
        hline(pg, x0, x0 + sw, y, C.ink, 0.6);
        table(pg, rowsOf(e), x0, y, sw, { keyW: 40, size: 6.5, maxLines: (kk) => (kk === 'NOTE' || kk === 'TAGS' || kk === 'WORK' || kk === 'CAPTION' ? 2 : 1), bottom: y0 + sh });
      }
    }
  }

  const pdf = await doc.save();
  return { pdf, pages: total, records, tracks };
}
