/**
 * 정답지 — data/eval/expected.csv
 *   파일명 | 분야 | 정답 태그 | 사진 속 글자 | 메모
 * 빈칸이어도 된다. 빈칸인 항목은 점수 계산에서 빠지고, 분석 결과 비교표는 그대로 볼 수 있다.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Domain } from '../vocab/vocabulary';
import { decodeCsvBytes, parseCsv, toCsv } from './csv';

export const ANSWER_KEY_FILE = 'expected.csv';
export const HEADER = ['파일명', '분야', '정답 태그', '사진 속 글자', '메모'] as const;

export interface AnswerRow {
  /** samples 폴더 기준 경로 (하위 폴더 포함, 예: "전시/IMG_0102.HEIC") */
  file: string;
  domain: Domain | null;
  tags: string[];
  ocr: string;
  note: string;
}

const PHOTO_EXT = /\.(heic|heif|jpe?g|png|webp)$/i;

/** samples 폴더의 사진 목록 (하위 폴더 포함, 이름순) */
export function listSamplePhotos(samplesDir: string): string[] {
  if (!fs.existsSync(samplesDir)) return [];
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'ko'))) {
      if (ent.name.startsWith('.')) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (PHOTO_EXT.test(ent.name)) out.push(path.relative(samplesDir, full).split(path.sep).join('/'));
    }
  };
  walk(samplesDir);
  return out;
}

export function parseDomain(v: string): Domain | null {
  const s = v.trim();
  if (/^(건축|architecture|arch|a)$/i.test(s)) return '건축';
  if (/^(전시|exhibition|exhi|e)$/i.test(s)) return '전시';
  return null;
}

export function splitTagCell(v: string): string[] {
  return v
    .split(/[,，、/;]|\n/)
    .map((s) => s.trim().replace(/^#/, '').trim())
    .filter(Boolean);
}

export function readAnswerKey(file: string): AnswerRow[] {
  if (!fs.existsSync(file)) return [];
  const rows = parseCsv(decodeCsvBytes(fs.readFileSync(file)));
  if (rows.length === 0) return [];
  const header = rows[0]!.map((h) => h.trim());
  const hasHeader = header.includes('파일명');
  // 제목 줄이 있으면 이름으로 찾고(없는 열은 빈칸), 없으면 기본 순서로 읽는다
  const col = (name: string, fallback: number) => (hasHeader ? header.indexOf(name) : fallback);
  const c = { file: col('파일명', 0), domain: col('분야', 1), tags: col('정답 태그', 2), ocr: col('사진 속 글자', 3), note: col('메모', 4) };
  return rows.slice(hasHeader ? 1 : 0).flatMap((r) => {
    const cell = (i: number) => (i >= 0 ? (r[i] ?? '') : '');
    const fileCell = cell(c.file).trim();
    if (!fileCell) return [];
    return [
      {
        file: fileCell,
        domain: parseDomain(cell(c.domain)),
        tags: splitTagCell(cell(c.tags)),
        ocr: cell(c.ocr).trim(),
        note: cell(c.note).trim(),
      },
    ];
  });
}

export function writeAnswerKey(file: string, rows: AnswerRow[]): void {
  const table = [
    [...HEADER],
    ...rows.map((r) => [r.file, r.domain ?? '', r.tags.join(', '), r.ocr, r.note]),
  ];
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, toCsv(table), 'utf8');
}

/** 하위 폴더 이름으로 분야 짐작: samples/전시/… → 전시 */
export function domainFromFolder(file: string): Domain | null {
  const parts = file.split('/').slice(0, -1);
  for (const p of parts) {
    const d = parseDomain(p);
    if (d) return d;
  }
  return null;
}

/**
 * 정답지 만들기·갱신: 새 사진은 줄을 추가하고, 이미 적어 둔 줄은 그대로 둔다.
 * 돌려주는 값: 추가된 사진 수, 사진 폴더에 없는 줄 수
 */
export function syncAnswerKey(samplesDir: string, file: string): { added: string[]; missing: string[]; total: number } {
  const photos = listSamplePhotos(samplesDir);
  const existing = readAnswerKey(file);
  const known = new Set(existing.map((r) => r.file));
  const added = photos.filter((p) => !known.has(p));
  const rows = [
    ...existing,
    ...added.map((p) => ({ file: p, domain: domainFromFolder(p), tags: [], ocr: '', note: '' })),
  ];
  writeAnswerKey(file, rows);
  const onDisk = new Set(photos);
  return { added, missing: existing.filter((r) => !onDisk.has(r.file)).map((r) => r.file), total: rows.length };
}
