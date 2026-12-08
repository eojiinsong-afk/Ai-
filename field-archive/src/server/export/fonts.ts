/**
 * PDF 글꼴 — 12단계: Noto Sans KR (한글) + Jost (Futura 계열 기하 산세리프, 영문·숫자).
 * 둘 다 node_modules/@expo-google-fonts 안의 TTF (따로 설치 없음).
 * 한글 글꼴은 6MB 라서 그 PDF 에 실제로 쓰는 글자만 HarfBuzz 로 잘라 넣는다 (보통 수십 KB).
 * 작은 영문 글꼴은 pdf-lib 가 직접 잘라 넣는다.
 */
import fs from 'node:fs';
import path from 'node:path';
import subsetFont from 'subset-font';
import { PROJECT_ROOT } from '../config';

const NM = path.join(PROJECT_ROOT, 'node_modules', '@expo-google-fonts');
export const FONT_FILES = {
  /** Jost 400 — 영문·숫자 본문 */
  sans: path.join(NM, 'jost/400Regular/Jost_400Regular.ttf'),
  /** Jost 500 */
  sansMed: path.join(NM, 'jost/500Medium/Jost_500Medium.ttf'),
  /** Jost 700 — 청구기호·제목 */
  sansBold: path.join(NM, 'jost/700Bold/Jost_700Bold.ttf'),
  /** Noto Sans KR 400 */
  kr: path.join(NM, 'noto-sans-kr/400Regular/NotoSansKR_400Regular.ttf'),
  /** Noto Sans KR 700 */
  krBold: path.join(NM, 'noto-sans-kr/700Bold/NotoSansKR_700Bold.ttf'),
} as const;
export type FontRole = keyof typeof FONT_FILES;

const raw = new Map<FontRole, Buffer>();
const read = (role: FontRole) => {
  let b = raw.get(role);
  if (!b) raw.set(role, (b = fs.readFileSync(FONT_FILES[role])));
  return b;
};

/** 늘 쓰는 글자 (영문·숫자·기호) — 데이터에 없어도 라벨에 쓰인다 */
const BASE = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('') + '©°′″·—–…↗▸×#';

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
