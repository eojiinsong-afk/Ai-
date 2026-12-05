/**
 * 폴더 이름 → 책 이름·방문 연월·분야
 *   202603_경복궁, 2026-03 경복궁, 2026.03 경복궁, 20260314_경복궁 → 경복궁 / 2026.03
 *   경복궁_2026.03, 경복궁 202603, 경복궁(2026-03)            → 경복궁 / 2026.03
 *   경복궁                                                   → 경복궁 / (연월 없음)
 * 이름에 '전시', '展', 'exhibition' 이 들어 있으면 전시 책으로 본다.
 */
import type { Domain } from '../vocab/vocabulary';

export interface ParsedFolderName {
  title: string;
  /** 'YYYY.MM' 또는 null */
  visitYm: string | null;
  /** 이름으로 알 수 있으면 '전시', 모르면 null */
  category: Domain | null;
}

const SEP = '[\\s._\\-]';
const DATE = `(\\d{4})${SEP}?(\\d{2})(?:${SEP}?(\\d{2}))?`;
const PREFIX = new RegExp(`^[\\[(]?${DATE}[\\])]?(?:${SEP}+|$)(.*)$`);
const SUFFIX = new RegExp(`^(.*?)${SEP}*[\\[(]?${DATE}[\\])]?$`);

function validYm(y: string, m: string, d?: string): string | null {
  const year = Number(y);
  const month = Number(m);
  if (year < 1900 || year > 2100 || month < 1 || month > 12) return null;
  if (d !== undefined && (Number(d) < 1 || Number(d) > 31)) return null;
  return `${y}.${m}`;
}

const cleanTitle = (s: string) => s.replace(/^[\s._\-()[\]]+|[\s._\-()[\]]+$/g, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();

export function detectCategory(name: string): Domain | null {
  return /전시|展|exhibition/i.test(name) ? '전시' : null;
}

export function parseFolderName(raw: string): ParsedFolderName {
  const name = raw.normalize('NFC').trim().replace(/\/+$/, '');
  const category = detectCategory(name);
  const pre = PREFIX.exec(name);
  if (pre) {
    const ym = validYm(pre[1]!, pre[2]!, pre[3]);
    const title = cleanTitle(pre[4] ?? '');
    if (ym && title) return { title, visitYm: ym, category };
  }
  const suf = SUFFIX.exec(name);
  if (suf) {
    const ym = validYm(suf[2]!, suf[3]!, suf[4]);
    const title = cleanTitle(suf[1] ?? '');
    if (ym && title) return { title, visitYm: ym, category };
  }
  return { title: cleanTitle(name) || name, visitYm: null, category };
}
