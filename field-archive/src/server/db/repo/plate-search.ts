/**
 * 17단계: 낱장 검색 — 검색 키워드가 '그 사진에' 붙은 도판만 고른다.
 * 문헌철 이름이 맞는다고 그 안의 사진을 통째로 내보내지 않는다 (예전 검색은 문헌철 이름도 사진마다 맞춰 봤다).
 *
 * 맞춰 보는 곳 (가까운 순서 = 순위):
 *   0 키워드(표준 태그 · 추가 태그 · 채집 칩)가 검색어와 같다 (동의어는 표준 단어로 바꿔서)
 *   1 키워드 안에 검색어가 들어 있다 ("셔터" → "셔터 개조")
 *   2 도판 캡션 · 사진 제목
 *   3 설명 · 사진 속 글자
 * 검색어가 여러 개면 모두 맞아야 한다.
 */
import type { Db } from '../db';
import type { Vocabulary } from '../../vocab/vocabulary';
import { type Photo, toPhoto } from './photos';
import { splitTerms } from './search';

export interface PlateHit {
  photo: Photo;
  /** 이 사진에서 검색어에 맞은 키워드 (화면에서 칩으로 보여 준다) */
  matched: string[];
  rank: number;
}

export interface PlateSearchResult {
  items: PlateHit[];
  total: number;
  terms: string[];
}

const low = (s: string) => s.normalize('NFC').toLowerCase().replace(/\s+/g, '');

/** 사진 한 장이 검색어 하나에 맞는지 — 맞으면 순위와 맞은 키워드 */
export function matchPlate(photo: Pick<Photo, 'tags' | 'extraTags' | 'detailTags' | 'plateCaption' | 'title' | 'description' | 'ocrText'>, term: string, canonical: string | null): { rank: number; matched: string[] } | null {
  const t = low(term);
  const c = canonical ? low(canonical) : null;
  if (!t) return null;
  const keywords = [...new Set([...photo.detailTags, ...photo.tags, ...photo.extraTags].filter(Boolean))];
  const exact = keywords.filter((k) => low(k) === t || (c !== null && low(k) === c));
  if (exact.length) return { rank: 0, matched: exact };
  const inside = keywords.filter((k) => low(k).includes(t) || (c !== null && low(k).includes(c)));
  if (inside.length) return { rank: 1, matched: inside };
  if ([photo.plateCaption, photo.title].some((s) => low(s ?? '').includes(t))) return { rank: 2, matched: [] };
  if ([photo.description, photo.ocrText].some((s) => low(s ?? '').includes(t))) return { rank: 3, matched: [] };
  return null;
}

export function searchPlates(db: Db, vocab: Pick<Vocabulary, 'canonical'>, q: string, limit = 300): PlateSearchResult {
  const terms = splitTerms(q);
  if (!terms.length) return { items: [], total: 0, terms };
  const rows = db.prepare(`SELECT * FROM archive_photos ORDER BY captured_at IS NULL, captured_at DESC, seq DESC`).all() as Parameters<typeof toPhoto>[0][];
  const canon = terms.map((t) => vocab.canonical(t));
  const hits: PlateHit[] = [];
  for (const r of rows) {
    const photo = toPhoto(r);
    let rank = 0;
    const matched: string[] = [];
    let ok = true;
    for (let i = 0; i < terms.length; i++) {
      const m = matchPlate(photo, terms[i]!, canon[i] ?? null);
      if (!m) {
        ok = false;
        break;
      }
      rank += m.rank;
      for (const k of m.matched) if (!matched.includes(k)) matched.push(k);
    }
    if (ok) hits.push({ photo, matched, rank });
  }
  hits.sort((a, b) => a.rank - b.rank);
  return { items: hits.slice(0, Math.max(1, Math.min(limit, 1000))), total: hits.length, terms };
}
