/**
 * PDF 글꼴 — 화면과 같은 Orbitron · IBM Plex Mono · IBM Plex Sans KR (모두 node_modules 안, 따로 설치 없음).
 * 한글 글꼴은 2.5MB 라서 그 PDF 에 실제로 쓰는 글자만 HarfBuzz 로 잘라 넣는다 (보통 수십 KB).
 * (pdf-lib 자체의 잘라 넣기는 큰 한글 글꼴에서 글자가 깨져서 한글만 HarfBuzz 로 자르고,
 *  작은 영문 글꼴은 pdf-lib 가 직접 잘라 넣는다 — @fontsource 의 Plex Mono 는 pdf-lib 가 읽지 못해서 IBM 공식 파일을 쓴다)
 */
import fs from 'node:fs';
import path from 'node:path';
import subsetFont from 'subset-font';
import { PROJECT_ROOT } from '../config';

const NM = path.join(PROJECT_ROOT, 'node_modules');
export const FONT_FILES = {
  display: path.join(NM, '@fontsource/orbitron/files/orbitron-latin-700-normal.woff'),
  mono: path.join(NM, '@ibm/plex-mono/fonts/complete/woff/IBMPlexMono-Regular.woff'),
  monoBold: path.join(NM, '@ibm/plex-mono/fonts/complete/woff/IBMPlexMono-Medium.woff'),
  kr: path.join(NM, '@ibm/plex-sans-kr/fonts/complete/woff/hinted/IBMPlexSansKR-Regular.woff'),
  krBold: path.join(NM, '@ibm/plex-sans-kr/fonts/complete/woff/hinted/IBMPlexSansKR-Medium.woff'),
} as const;
export type FontRole = keyof typeof FONT_FILES;

const raw = new Map<FontRole, Buffer>();
const read = (role: FontRole) => {
  let b = raw.get(role);
  if (!b) raw.set(role, (b = fs.readFileSync(FONT_FILES[role])));
  return b;
};

/** 늘 쓰는 글자 (영문·숫자·기호) — 데이터에 없어도 라벨에 쓰인다 */
const BASE = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('') + '°′″·—–…↗▸×';

const HARFBUZZ: ReadonlySet<FontRole> = new Set(['kr', 'krBold']);

export interface FontBytes {
  bytes: Uint8Array;
  /** pdf-lib 가 직접 잘라 넣을지 (영문 글꼴) */
  subset: boolean;
}

/** text 에 쓰인 글자만 담은 글꼴들 */
export async function subsetFonts(text: string): Promise<Record<FontRole, FontBytes>> {
  const chars = [...new Set(BASE + text.normalize('NFC'))].join('');
  const roles = Object.keys(FONT_FILES) as FontRole[];
  const out = await Promise.all(
    roles.map(async (r): Promise<FontBytes> => (HARFBUZZ.has(r) ? { bytes: new Uint8Array(await subsetFont(read(r), chars, { targetFormat: 'truetype' })), subset: false } : { bytes: new Uint8Array(read(r)), subset: true })),
  );
  return Object.fromEntries(roles.map((r, i) => [r, out[i]!])) as Record<FontRole, FontBytes>;
}
