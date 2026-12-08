/**
 * 12단계: AI 훈련 — 키워드 사전·금지어·규칙·고정 예시(Few-Shot)를 데이터베이스에 두고,
 * 모든 Gemini/Ollama 지시문에 덧붙인다. 처음 값은 archivist-keyword-vocab.md (training-seed.ts).
 * 데이터베이스 표라서 demo:save / demo:reset 에 자동으로 함께 저장·되돌려진다.
 */
import { type Db, nowIso, transaction } from '../db/db';
import { thumbKeyOf } from '../db/repo/books';
import { SEED_BANNED, SEED_CATEGORIES, SEED_RULES } from './training-seed';

export const CATEGORY_LABEL: Record<string, string> = Object.fromEntries(SEED_CATEGORIES.map((c) => [c.category, c.label]));
export const CATEGORY_ORDER = SEED_CATEGORIES.map((c) => c.category);

export interface TrainingGroup {
  group: string;
  words: string[];
}
export interface TrainingCategory {
  category: string;
  label: string;
  groups: TrainingGroup[];
}
export interface FewshotExample {
  photoId: string;
  objectKey: string;
  thumbKey: string;
  caption: string;
  details: string[];
  bookTitle: string;
  callNumber: string | null;
}
export interface Training {
  categories: TrainingCategory[];
  banned: string[];
  rules: string[];
  fewshot: FewshotExample[];
}

const clean = (w: unknown, max = 40) => (typeof w === 'string' ? w.normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, max) : '');

function seedInto(db: Db) {
  db.exec('DELETE FROM ai_vocab; DELETE FROM ai_banned; DELETE FROM ai_rules;');
  const iv = db.prepare('INSERT OR IGNORE INTO ai_vocab (category, grp, word, position) VALUES (?, ?, ?, ?)');
  let pos = 0;
  for (const c of SEED_CATEGORIES) for (const g of c.groups) for (const w of g.words) iv.run(c.category, g.group, w, pos++);
  const ib = db.prepare('INSERT OR IGNORE INTO ai_banned (word) VALUES (?)');
  for (const w of SEED_BANNED) ib.run(w);
  const ir = db.prepare('INSERT INTO ai_rules (position, text) VALUES (?, ?)');
  SEED_RULES.forEach((t, i) => ir.run(i, t));
  db.prepare("INSERT OR REPLACE INTO ai_meta (key, value) VALUES ('seeded', ?)").run(nowIso());
}

/** 처음 한 번 (또는 예전 시연 저장본을 되돌린 뒤) 사전을 채운다 */
export function ensureTrainingSeed(db: Db): void {
  const done = db.prepare("SELECT value FROM ai_meta WHERE key = 'seeded'").get();
  if (!done) transaction(db, () => seedInto(db));
}

/** [기본 사전으로 되돌리기] — 어휘·금지어·규칙만 (고정 예시는 그대로) */
export function resetTraining(db: Db): Training {
  transaction(db, () => seedInto(db));
  return getTraining(db);
}

export function listFewshot(db: Db, limit = 12): FewshotExample[] {
  const rows = db
    .prepare(
      `SELECT p.id, p.object_key, p.plate_caption, p.detail_tags_json, p.title, b.title AS book_title, b.call_number
       FROM ai_fewshot f JOIN archive_photos p ON p.id = f.photo_id JOIN books b ON b.id = p.book_id
       ORDER BY f.created_at DESC LIMIT ?`,
    )
    .all(limit) as Array<Record<string, string | null>>;
  return rows.map((r) => {
    return {
      photoId: String(r.id),
      objectKey: String(r.object_key),
      thumbKey: thumbKeyOf(String(r.id)),
      caption: String(r.plate_caption || r.title || ''),
      details: (() => {
        try {
          return (JSON.parse(String(r.detail_tags_json ?? '[]')) as unknown[]).map(String);
        } catch {
          return [];
        }
      })(),
      bookTitle: String(r.book_title ?? ''),
      callNumber: r.call_number ? String(r.call_number) : null,
    };
  });
}

export function getTraining(db: Db): Training {
  ensureTrainingSeed(db);
  const rows = db.prepare('SELECT category, grp, word FROM ai_vocab ORDER BY position, id').all() as Array<{ category: string; grp: string; word: string }>;
  const cats = new Map<string, Map<string, string[]>>();
  for (const c of CATEGORY_ORDER) cats.set(c, new Map());
  for (const r of rows) {
    const c = cats.get(r.category) ?? cats.set(r.category, new Map()).get(r.category)!;
    const g = c.get(r.grp) ?? c.set(r.grp, []).get(r.grp)!;
    g.push(r.word);
  }
  // 시드에 있던 묶음은 비어도 자리를 남겨 둔다 (단어를 다시 넣을 수 있게)
  for (const sc of SEED_CATEGORIES) for (const g of sc.groups) if (!cats.get(sc.category)!.has(g.group)) cats.get(sc.category)!.set(g.group, []);
  const order = (cat: string, grp: string) => SEED_CATEGORIES.find((c) => c.category === cat)?.groups.findIndex((g) => g.group === grp) ?? 99;
  return {
    categories: [...cats].map(([category, groups]) => ({
      category,
      label: CATEGORY_LABEL[category] ?? category,
      groups: [...groups].map(([group, words]) => ({ group, words })).sort((a, b) => (order(category, a.group) + 1 || 99) - (order(category, b.group) + 1 || 99)),
    })),
    banned: (db.prepare('SELECT word FROM ai_banned ORDER BY rowid').all() as Array<{ word: string }>).map((r) => r.word),
    rules: (db.prepare('SELECT text FROM ai_rules ORDER BY position').all() as Array<{ text: string }>).map((r) => r.text),
    fewshot: listFewshot(db),
  };
}

export function addWord(db: Db, category: string, group: string, word: string): void {
  ensureTrainingSeed(db);
  const w = clean(word);
  if (!w) throw new Error('넣을 단어를 적어 주세요');
  if (!CATEGORY_LABEL[category]) throw new Error('분류를 골라 주세요');
  const max = Number((db.prepare('SELECT COALESCE(MAX(position), 0) AS m FROM ai_vocab').get() as { m: number }).m);
  db.prepare('INSERT OR IGNORE INTO ai_vocab (category, grp, word, position) VALUES (?, ?, ?, ?)').run(category, clean(group, 30), w, max + 1);
}

export function removeWord(db: Db, category: string, word: string): void {
  db.prepare('DELETE FROM ai_vocab WHERE category = ? AND word = ?').run(category, clean(word));
}

export function addBanned(db: Db, word: string): void {
  ensureTrainingSeed(db);
  const w = clean(word, 20);
  if (!w) throw new Error('금지어를 적어 주세요');
  db.prepare('INSERT OR IGNORE INTO ai_banned (word) VALUES (?)').run(w);
}

export function removeBanned(db: Db, word: string): void {
  db.prepare('DELETE FROM ai_banned WHERE word = ?').run(clean(word, 20));
}

export function setRules(db: Db, rules: unknown): string[] {
  if (!Array.isArray(rules)) throw new Error('규칙 목록 형식이 올바르지 않습니다');
  const list = rules.map((r) => clean(r, 400)).filter(Boolean).slice(0, 20);
  transaction(db, () => {
    db.exec('DELETE FROM ai_rules');
    const ins = db.prepare('INSERT INTO ai_rules (position, text) VALUES (?, ?)');
    list.forEach((t, i) => ins.run(i, t));
  });
  return list;
}

/** 도판을 고정 예시로 꽂기 / 빼기 */
export function setFewshot(db: Db, photoId: string, pinned: boolean): void {
  if (pinned) db.prepare('INSERT OR IGNORE INTO ai_fewshot (photo_id, created_at) VALUES (?, ?)').run(photoId, nowIso());
  else db.prepare('DELETE FROM ai_fewshot WHERE photo_id = ?').run(photoId);
}

export function isFewshot(db: Db, photoId: string): boolean {
  return !!db.prepare('SELECT 1 FROM ai_fewshot WHERE photo_id = ?').get(photoId);
}

/** 금지어를 단독 키워드에서 뺀다 ("노출 천장"은 남고 "천장"만 빠진다) */
export function dropBanned(words: readonly string[], banned: readonly string[]): string[] {
  const set = new Set(banned.map((b) => b.replace(/\s+/g, '')));
  return words.filter((w) => !set.has(w.replace(/\s+/g, '')));
}

/** 건축 프로그램 단어들 (분류 이름 후보) */
export const programWords = (t: Training) => t.categories.find((c) => c.category === 'program')?.groups.flatMap((g) => g.words) ?? [];

/**
 * 지시문에 덧붙일 훈련 글.
 *  · photo: 사진 한 장 분석용 (짧게: 규칙 + 금지어 + 고정 예시)
 *  · dossier: 문헌철 통합 분석용 (규칙 + 금지어 + 전체 어휘 사전 + 고정 예시)
 */
export function trainingText(t: Training, mode: 'photo' | 'dossier'): string {
  const out: string[] = ['[ARCHIVIST 키워드 훈련 규칙 — 반드시 따른다]'];
  t.rules.forEach((r, i) => out.push(`${i + 1}. ${r}`));
  if (t.banned.length) out.push(`[금지어 — 단독 키워드로 절대 쓰지 않는다] ${t.banned.join(', ')}`);
  if (mode === 'dossier') {
    out.push('[표준 어휘 사전 — 키워드는 가능하면 이 단어를 쓴다. 사용자 메모·음성의 구체 표현이 있으면 그것이 먼저]');
    for (const c of t.categories) {
      const groups = c.groups.filter((g) => g.words.length);
      if (!groups.length) continue;
      out.push(`■ ${c.label}`);
      for (const g of groups) out.push(`  - ${g.group}: ${g.words.join(', ')}`);
    }
  }
  const shots = t.fewshot.filter((f) => f.caption || f.details.length).slice(0, mode === 'dossier' ? 8 : 5);
  if (shots.length) {
    out.push('[사용자가 직접 고친 고정 예시 — 같은 문체·단어 선택을 따른다]');
    for (const f of shots) out.push(`  · ${f.callNumber ?? f.bookTitle}: "${f.caption}"${f.details.length ? ` #${f.details.join(' #')}` : ''}`);
  }
  return out.join('\n');
}

export function trainingSystemText(db: Db, mode: 'photo' | 'dossier'): string {
  return trainingText(getTraining(db), mode);
}
