/**
 * 9단계: 문헌철 통합 분석 — 사진들 + 음성(또는 텍스트 메모)을 단 1회 요청으로 보내
 * 청구기호 · 서지 항목 · 3줄 초록 · 도판 캡션·채집 칩을 만들어 저장한다.
 *  · Gemini: 사진 여러 장 + 음성 파일을 한 요청에 그대로 넣는다 (음성 받아쓰기 포함)
 *  · 그 밖의 연결(시험용 가짜 AI): 사진을 번호 붙인 한 장짜리 밀착 인화(contact sheet)로 묶어 보낸다 (음성은 받아쓰지 못함)
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { GeminiProvider, type GeminiPart } from '../ai/gemini';
import type { VisionProvider } from '../ai/provider';
import { type Db, nowIso, transaction } from '../db/db';
import { type Book, BookNotFoundError, type Dossier, getBook } from '../db/repo/books';
import { getPhoto, listPhotosInBook, type Photo } from '../db/repo/photos';
import type { EventBus } from '../events/bus';
import { buildDossierPrompt, type Correction, DOSSIER_SCHEMA, issueCallNumber, normalizeClassName, parseDossier, yymmOf } from './catalog';
import { dropBanned, getTraining, programWords, trainingText } from './training';

export interface DossierDeps {
  db: Db;
  dataDir: string;
  provider: VisionProvider;
  bus: EventBus;
  /** Gemini 로 보내는 사진의 긴 변 (기본 1280px) */
  geminiMaxPx?: number;
}

/** 한 문헌철에 보낼 사진 수 상한 (무료 한도·속도) */
export const MAX_PLATES = 16;

/**
 * 맥북 마이크 녹음 파일 → Gemini 에 보낼 MIME (코덱 꼬리표 없이).
 * Safari 의 MediaRecorder 는 audio/mp4(AAC), Chrome 은 audio/webm(Opus) 로 녹음한다.
 */
export const AUDIO_MIME: Record<string, string> = {
  '.webm': 'audio/webm',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mp3',
  '.aac': 'audio/aac',
};

/** 'audio/webm;codecs=opus' → 'audio/webm' · 파일 이름 확장자로도 */
export function normalizeAudioMime(mimeOrName: string): string {
  const s = (mimeOrName ?? '').trim().toLowerCase();
  const ext = path.extname(s);
  if (ext && AUDIO_MIME[ext]) return AUDIO_MIME[ext]!;
  const base = s.split(';')[0]!.trim();
  if (base === 'audio/x-m4a' || base === 'audio/m4a' || base === 'video/mp4') return 'audio/mp4';
  if (base === 'video/webm') return 'audio/webm';
  if (base === 'audio/mpeg') return 'audio/mp3';
  if (base === 'audio/x-wav' || base === 'audio/wave') return 'audio/wav';
  return base.startsWith('audio/') ? base : 'audio/webm';
}

/** MIME → 저장할 확장자 */
export function audioExtFor(mime: string): string {
  const m = normalizeAudioMime(mime);
  return Object.entries(AUDIO_MIME).find(([, v]) => v === m)?.[0] ?? '.webm';
}

const running = new Set<string>();
export const dossierRunning = (bookId: string) => running.has(bookId);

export function listClasses(db: Db): Array<{ name: string; createdAt: string; count: number }> {
  return (
    db
      .prepare(
        `SELECT c.name, c.created_at AS createdAt, (SELECT COUNT(*) FROM books b WHERE b.class_name = c.name) AS count
         FROM catalog_classes c ORDER BY c.created_at, c.name`,
      )
      .all() as Array<{ name: string; createdAt: string; count: number }>
  ).map((r) => ({ ...r, count: Number(r.count) }));
}

const classLocked = (db: Db, bookId: string) => Number((db.prepare('SELECT class_locked AS l FROM books WHERE id = ?').get(bookId) as { l?: number } | undefined)?.l ?? 0) === 1;

/**
 * 17단계: 분류를 직접 고르기 (없던 이름이면 새 분류로 등재). 고른 분류는 잠가서 다시 통합 분석해도 바뀌지 않는다.
 * 분류가 바뀌면 청구기호도 그 분류의 다음 번호로 새로 받는다.
 */
export function setBookClass(db: Db, bus: EventBus, bookId: string, raw: string): { book: Book; newClass: string | null } {
  const book = getBook(db, bookId);
  if (!book) throw new BookNotFoundError(bookId);
  const classes = listClasses(db).map((c) => c.name);
  if (!(raw ?? '').replace(/[^가-힣]/g, '')) throw new Error('분류 이름은 한글 2글자 이상으로 적어 주세요');
  const className = normalizeClassName(raw, classes, programWords(getTraining(db)));
  const isNew = !classes.includes(className);
  const taken = (db.prepare('SELECT call_number FROM books WHERE call_number IS NOT NULL AND id <> ?').all(bookId) as Array<{ call_number: string }>).map((r) => r.call_number);
  const callNumber = book.callNumber && book.className === className ? book.callNumber : issueCallNumber(className, yymmOf(book.visitYm), taken);
  transaction(db, () => {
    db.prepare('UPDATE books SET class_name = ?, call_number = ?, class_locked = 1, updated_at = ? WHERE id = ?').run(className, callNumber, nowIso(), bookId);
    if (isNew) db.prepare('INSERT OR IGNORE INTO catalog_classes (name, created_at, first_book_id) VALUES (?, ?, ?)').run(className, nowIso(), bookId);
  });
  bus.emit({ type: 'books-changed' });
  if (isNew) bus.emit({ type: 'class-registered', name: className, callNumber, bookId });
  return { book: getBook(db, bookId)!, newClass: isNew ? className : null };
}

export function recentCorrections(db: Db, limit = 6): Correction[] {
  return (db.prepare('SELECT book_title AS bookTitle, before_text AS before, after_text AS after FROM plate_corrections ORDER BY id DESC LIMIT ?').all(limit) as unknown as Correction[]).reverse();
}

/** 도판 캡션·칩을 사람이 고친다 → 교정 내역에 남겨 다음 분석의 참고 예시로 */
export function editPlate(db: Db, photoId: string, patch: { caption?: string; details?: string[] }): Photo {
  const p = getPhoto(db, photoId);
  if (!p) throw new Error('도판을 찾을 수 없습니다');
  const caption = patch.caption !== undefined ? patch.caption.trim().slice(0, 80) : p.plateCaption;
  const details = patch.details !== undefined ? [...new Set(patch.details.map((d) => d.trim().slice(0, 40)).filter(Boolean))].slice(0, 8) : p.detailTags;
  const fmt = (c: string, d: string[]) => [c, d.length ? `#${d.join(' #')}` : ''].filter(Boolean).join(' ');
  const before = fmt(p.plateCaption, p.detailTags);
  const after = fmt(caption, details);
  transaction(db, () => {
    db.prepare('UPDATE archive_photos SET plate_caption = ?, detail_tags_json = ?, plate_edited = 1, updated_at = ? WHERE id = ?').run(caption, JSON.stringify(details), nowIso(), photoId);
    if (before !== after && after) {
      const book = getBook(db, p.bookId);
      db.prepare('INSERT INTO plate_corrections (photo_id, book_title, before_text, after_text, created_at) VALUES (?, ?, ?, ?, ?)').run(photoId, book?.title ?? '', before || '(빈칸)', after, nowIso());
    }
  });
  return getPhoto(db, photoId)!;
}

function gpsCenter(photos: Photo[], manual: { lat: number; lng: number } | null): string | null {
  if (manual) return `${manual.lat.toFixed(5)}, ${manual.lng.toFixed(5)} (직접 입력)`;
  const pts = photos.map((p) => (p.metadata as { gps?: { lat: number; lng: number } }).gps).filter((g): g is { lat: number; lng: number } => !!g);
  if (!pts.length) return null;
  const lat = pts.reduce((s, g) => s + g.lat, 0) / pts.length;
  const lng = pts.reduce((s, g) => s + g.lng, 0) / pts.length;
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

async function jpegOf(dataDir: string, p: Photo, px: number): Promise<Buffer> {
  return sharp(path.join(dataDir, p.objectKey)).rotate().resize(px, px, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer();
}

/** 사진 여러 장을 한 번에 못 받는 연결용: 번호를 찍은 밀착 인화 한 장 */
export async function contactSheet(dataDir: string, photos: Photo[], cell = 360): Promise<Buffer> {
  const cols = Math.min(4, Math.max(1, Math.ceil(Math.sqrt(photos.length))));
  const rows = Math.ceil(photos.length / cols);
  const tiles = await Promise.all(
    photos.map(async (p, i) => {
      const img = await sharp(path.join(dataDir, p.objectKey)).rotate().resize(cell, cell, { fit: 'cover' }).jpeg().toBuffer();
      const label = Buffer.from(`<svg width="${cell}" height="${cell}"><rect width="54" height="34" fill="#F23920"/><text x="8" y="25" font-size="24" font-family="sans-serif" font-weight="700" fill="#fff">${i + 1}</text></svg>`);
      return { input: await sharp(img).composite([{ input: label, left: 0, top: 0 }]).toBuffer(), left: (i % cols) * cell, top: Math.floor(i / cols) * cell };
    }),
  );
  return sharp({ create: { width: cols * cell, height: rows * cell, channels: 3, background: '#24221F' } }).composite(tiles).jpeg({ quality: 80 }).toBuffer();
}

export interface DossierOutcome {
  book: Book;
  newClass: string | null;
}

/** 통합 분석 한 번. 같은 문헌철이 이미 돌고 있으면 기다리지 않고 거절 */
export async function runDossier(deps: DossierDeps, bookId: string): Promise<DossierOutcome> {
  const { db, dataDir, provider, bus } = deps;
  const maxPx = deps.geminiMaxPx ?? 1280;
  if (running.has(bookId)) throw new Error('이 문헌철은 이미 분석 중입니다');
  const book0 = getBook(db, bookId);
  if (!book0) throw new Error('문헌철을 찾을 수 없습니다');
  running.add(bookId);
  const setStatus = (status: Book['dossierStatus'], error: string | null) => {
    db.prepare('UPDATE books SET dossier_status = ?, dossier_error = ?, updated_at = ? WHERE id = ?').run(status, error, nowIso(), bookId);
    bus.emit({ type: 'books-changed' });
  };
  setStatus('processing', null);
  try {
    const photos = listPhotosInBook(db, bookId).slice(0, MAX_PLATES);
    const audioPath = book0.audioKey ? path.join(dataDir, book0.audioKey) : null;
    const hasAudio = !!audioPath && fs.existsSync(audioPath) && provider instanceof GeminiProvider;
    if (!photos.length && !book0.memo.trim() && !hasAudio) throw new Error('분석할 도판·메모·음성이 없습니다');
    const classes = listClasses(db).map((c) => c.name);
    const training = getTraining(db);
    const programs = programWords(training);
    const region = (book0.locationAddress as { region?: string } | null)?.region ?? null;
    const prompt = buildDossierPrompt({
      title: book0.title,
      visitYm: book0.visitYm,
      region,
      gps: gpsCenter(photos, book0.geo),
      memo: book0.memo,
      hasAudio,
      plates: photos.map((p, i) => ({ index: i + 1, filename: p.filename, title: p.title, tags: [...p.tags, ...p.extraTags] })),
      classes,
      corrections: recentCorrections(db),
      training: trainingText(training, 'dossier'),
    });

    let text: string;
    if (provider instanceof GeminiProvider) {
      const parts: GeminiPart[] = [];
      // 고정 예시(Few-Shot): 사람이 고친 도판 사진 + 그 캡션·키워드를 먼저 보여 준다 (이 문헌철 사진은 빼고)
      const own = new Set(photos.map((p) => p.id));
      const shots = training.fewshot.filter((f) => !own.has(f.photoId) && (f.caption || f.details.length) && fs.existsSync(path.join(dataDir, f.objectKey))).slice(0, 4);
      for (const f of shots) {
        parts.push({ text: `[고정 예시 — 정답 예] 캡션: "${f.caption}" / 키워드: ${f.details.join(', ') || '(없음)'}` });
        parts.push({ inlineData: { mimeType: 'image/jpeg', data: (await sharp(path.join(dataDir, f.objectKey)).rotate().resize(512, 512, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 70 }).toBuffer()).toString('base64') } });
      }
      if (shots.length) parts.push({ text: '— 여기까지 예시. 아래부터 이번 문헌철 —' });
      for (const [i, p] of photos.entries()) {
        parts.push({ text: `도판 ${i + 1} (${p.filename})` });
        parts.push({ inlineData: { mimeType: 'image/jpeg', data: (await jpegOf(dataDir, p, maxPx)).toString('base64') } });
      }
      if (hasAudio) parts.push({ inlineData: { mimeType: normalizeAudioMime(audioPath!), data: fs.readFileSync(audioPath!).toString('base64') } });
      parts.push({ text: prompt.user });
      text = (await provider.client.generate(prompt.system, parts, { maxOutputTokens: 8192 })).text;
    } else {
      const sheet = photos.length ? await contactSheet(dataDir, photos.slice(0, 12)) : await sharp({ create: { width: 64, height: 64, channels: 3, background: '#24221F' } }).jpeg().toBuffer();
      const user = `${prompt.user}\n\n(사진은 번호가 찍힌 밀착 인화 한 장으로 보냅니다. 번호 = 도판 index)`;
      text = (await provider.analyze({ system: prompt.system, user, imageBase64: sheet.toString('base64'), schema: DOSSIER_SCHEMA as unknown as Record<string, unknown>, settings: { numPredict: 2048 } })).text;
    }

    const ans = parseDossier(text, photos.length);
    // 금지어(건물·벽·창문…)는 단독 키워드에서 뺀다
    ans.details = dropBanned(ans.details, training.banned);
    for (const pl of ans.plates) pl.details = dropBanned(pl.details, training.banned);
    // 사용자가 직접 고른 분류(class_locked)는 그대로 둔다
    const locked = classLocked(db, bookId) && !!book0.className;
    const className = locked ? book0.className! : normalizeClassName(ans.className, classes, programs);
    const isNew = !classes.includes(className);
    const book = getBook(db, bookId)!;
    const taken = (db.prepare('SELECT call_number FROM books WHERE call_number IS NOT NULL AND id <> ?').all(bookId) as Array<{ call_number: string }>).map((r) => r.call_number);
    const callNumber = book.callNumber && book.className === className ? book.callNumber : issueCallNumber(className, yymmOf(book.visitYm), taken);
    const dossier: Dossier = {
      title: ans.title || book.title,
      location: ans.location || region || '',
      structure: ans.structure,
      circulation: ans.circulation,
      alteration: ans.alteration,
      details: ans.details,
      abstract: ans.abstract,
      transcript: hasAudio ? ans.transcript : '',
      spokenPlace: ans.spokenPlace,
      model: provider.model,
      analyzedAt: nowIso(),
    };
    const changed: string[] = [];
    transaction(db, () => {
      const rename = /^(AirDrop 접수|접수 \d{4}\.)/.test(book.title) && ans.title ? ans.title.slice(0, 100) : null;
      db.prepare(
        `UPDATE books SET call_number = ?, class_name = ?, dossier_json = ?, dossier_status = 'done', dossier_error = NULL, title = COALESCE(?, title), updated_at = ? WHERE id = ?`,
      ).run(callNumber, className, JSON.stringify(dossier), rename, nowIso(), bookId);
      if (isNew) db.prepare('INSERT OR IGNORE INTO catalog_classes (name, created_at, first_book_id) VALUES (?, ?, ?)').run(className, nowIso(), bookId);
      const up = db.prepare('UPDATE archive_photos SET plate_caption = ?, detail_tags_json = ?, updated_at = ? WHERE id = ? AND plate_edited = 0');
      for (const pl of ans.plates) {
        const p = photos[pl.index - 1]!;
        if (up.run(pl.caption, JSON.stringify(pl.details), nowIso(), p.id).changes) changed.push(p.id);
      }
    });
    for (const id of changed) bus.emit({ type: 'photo-updated', photo: getPhoto(db, id)! });
    bus.emit({ type: 'books-changed' });
    if (isNew) bus.emit({ type: 'class-registered', name: className, callNumber, bookId });
    bus.emit({ type: 'dossier', bookId, status: 'done', callNumber });
    return { book: getBook(db, bookId)!, newClass: isNew ? className : null };
  } catch (err) {
    const msg = (err as Error).message;
    setStatus('failed', msg.slice(0, 300));
    bus.emit({ type: 'dossier', bookId, status: 'failed', error: msg });
    throw err;
  } finally {
    running.delete(bookId);
  }
}
