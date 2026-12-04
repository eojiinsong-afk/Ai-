/**
 * 통합 검색 — 검색어 + 태그 겹쳐 찾기 + 분야·책 필터를 한 번에.
 *
 * 검색어 한 단어마다 이렇게 찾는다 (여러 단어면 모두 만족하는 사진만):
 *   0순위 태그 일치   — 단어장으로 표준 태그를 찾아 그 태그가 붙은 사진 ("콘크리트" → 노출콘크리트)
 *   1순위 제목 일치   — 사진 제목 또는 책 이름에 들어 있음
 *   2순위 글자 일치   — 설명·사진 속 글자·태그 글자에 들어 있음
 *                      (3글자 이상은 빠른 글자 색인, 2글자 이하는 직접 비교)
 * 결과는 순위가 높은 사진부터, 같은 순위 안에서는 최근 촬영 순.
 */
import type { Domain, Vocabulary } from '../../vocab/vocabulary';
import { normalizeKey } from '../../vocab/vocabulary';
import type { Db } from '../db';
import { type Photo, toPhoto } from './photos';

export interface SearchQuery {
  /** 검색창에 입력한 말 (띄어쓰기로 여러 단어) */
  q?: string;
  /** 겹쳐 찾을 태그 (모두 붙은 사진만) */
  tags?: string[];
  domain?: Domain;
  bookId?: string;
  limit?: number;
  offset?: number;
}

export interface SearchResult {
  items: Photo[];
  total: number;
  /** 실제로 적용된 태그 (동의어를 표준 태그로 바꾼 뒤) */
  appliedTags: string[];
  /** 검색어 단어별로 찾아 낸 표준 태그 (없으면 null) */
  termTags: Array<{ term: string; tag: string | null }>;
}

const MAX_LIMIT = 1000;

/** 검색어를 단어로 나눈다 (따옴표·쉼표 정리, 중복 제거) */
export function splitTerms(q: string | undefined): string[] {
  if (!q) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of q.normalize('NFC').split(/[\s,]+/u)) {
    const t = raw.replace(/^["'#]+|["']+$/gu, '').trim();
    const key = normalizeKey(t);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out.slice(0, 8);
}

/** 빠른 글자 색인용 검색식: 한 덩어리 글자로 찾기 */
const ftsPhrase = (term: string) => `"${term.replace(/"/g, '""')}"`;

export function searchPhotos(db: Db, vocab: Vocabulary, query: SearchQuery): SearchResult {
  const params: Record<string, string | number | null> = {};
  const where: string[] = [];
  const rankParts: string[] = [];

  // ── 태그 겹쳐 찾기 ──
  const appliedTags: string[] = [];
  for (const raw of query.tags ?? []) {
    const tag = vocab.canonical(raw) ?? raw.trim();
    if (tag && !appliedTags.includes(tag)) appliedTags.push(tag);
  }
  appliedTags.forEach((tag, i) => {
    params[`tag${i}`] = tag;
    where.push(`EXISTS (SELECT 1 FROM photo_tags t WHERE t.photo_id = p.id AND t.tag = :tag${i})`);
  });

  // ── 검색어 ──
  const terms = splitTerms(query.q);
  const termTags = terms.map((term) => ({ term, tag: vocab.canonical(term) }));
  termTags.forEach(({ term, tag }, i) => {
    params[`term${i}`] = term.toLowerCase();
    let tagHit = '0';
    if (tag) {
      params[`ttag${i}`] = tag;
      tagHit = `EXISTS (SELECT 1 FROM photo_tags t WHERE t.photo_id = p.id AND t.tag = :ttag${i})`;
    }
    const titleHit = `(instr(lower(p.title), :term${i}) > 0 OR instr(lower(b.title), :term${i}) > 0)`;
    let textHit: string;
    if ([...term].length >= 3) {
      params[`fts${i}`] = ftsPhrase(term);
      textHit = `p.seq IN (SELECT rowid FROM photos_fts WHERE photos_fts MATCH :fts${i})`;
    } else {
      textHit = `(instr(lower(p.description), :term${i}) > 0 OR instr(lower(p.ocr_text), :term${i}) > 0
                  OR instr(lower(p.tags_json), :term${i}) > 0 OR instr(lower(p.extra_tags_json), :term${i}) > 0)`;
    }
    const rank = `(CASE WHEN ${tagHit} THEN 0 WHEN ${titleHit} THEN 1 WHEN ${textHit} THEN 2 ELSE NULL END)`;
    rankParts.push(rank);
    where.push(`${rank} IS NOT NULL`);
  });

  if (query.domain) {
    params.domain = query.domain;
    // 분석 전 사진은 책의 분야를 따른다
    where.push(`COALESCE(p.domain, b.category) = :domain`);
  }
  if (query.bookId) {
    params.bookId = query.bookId;
    where.push(`p.book_id = :bookId`);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const rankSql = rankParts.length ? rankParts.join(' + ') : '0';
  const limit = Math.max(1, Math.min(query.limit ?? 200, MAX_LIMIT));
  const offset = Math.max(0, query.offset ?? 0);

  const from = `FROM archive_photos p JOIN books b ON b.id = p.book_id ${whereSql}`;
  const total = Number((db.prepare(`SELECT COUNT(*) AS n ${from}`).get(params) as { n: number }).n);
  const rows = db
    .prepare(
      `SELECT p.*, ${rankSql} AS rank ${from}
       ORDER BY rank, p.captured_at IS NULL, p.captured_at DESC, p.seq DESC
       LIMIT ${limit} OFFSET ${offset}`,
    )
    .all(params) as Record<string, unknown>[];

  return { items: rows.map(toPhoto), total, appliedTags, termTags };
}

/** 태그 목록과 사진 수 (필터 칩·자동완성용). 많이 쓰인 순 */
export function tagCounts(db: Db, opts: { domain?: Domain; bookId?: string } = {}): Array<{ tag: string; kind: 'standard' | 'extra'; count: number }> {
  const where: string[] = [];
  const params: Record<string, string> = {};
  if (opts.domain) {
    params.domain = opts.domain;
    where.push('COALESCE(p.domain, b.category) = :domain');
  }
  if (opts.bookId) {
    params.bookId = opts.bookId;
    where.push('p.book_id = :bookId');
  }
  const rows = db
    .prepare(
      `SELECT t.tag, t.kind, COUNT(*) AS n FROM photo_tags t
       JOIN archive_photos p ON p.id = t.photo_id JOIN books b ON b.id = p.book_id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       GROUP BY t.tag, t.kind ORDER BY n DESC, t.tag`,
    )
    .all(params) as Array<{ tag: string; kind: 'standard' | 'extra'; n: number }>;
  return rows.map((r) => ({ tag: r.tag, kind: r.kind, count: Number(r.n) }));
}
