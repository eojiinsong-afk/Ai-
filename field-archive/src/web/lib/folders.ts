/**
 * 13단계 서류철 더미 (DOM 없음, 시험 가능) — 분류마다 종이 색, 색인 탭 위치, 손을 올리면 아래 서류철이 벌어지는 거리.
 */

/** 17단계 팔레트 — 서류철 · 지도 핀 · 색인 칩 · 떠 있는 포스트잇이 모두 이 다섯 색만 쓴다 (글자는 늘 #111111) */
export const PALETTE = { blue: '#5B96F1', red: '#E35F5A', green: '#6ECB7B', yellow: '#FFE431', grey: '#D9D9D9' } as const;

/** 18단계 콜라주 9색 — ARCHIVIST 표지 글자에서 뽑은 인쇄 조각 색. 서류철 몸통은 #D8D8D5 그대로, 탭과 분류 꼬리표만 이 색을 쓴다 */
export const COLLAGE = {
  navy: '#2B415C',
  red: '#C8372D',
  gold: '#E6C229',
  cream: '#E5DEC9',
  teal: '#2B9BB5',
  sand: '#E3C575',
  green: '#699A73',
  orange: '#E05A3C',
  ink: '#1C1C1B',
} as const;
/** 서류철 몸통 */
export const FOLDER_BODY = '#D8D8D5';

/** 분류 이름의 낱말 → 색 (앞에 있는 것이 먼저). 어디에도 안 맞으면 기본 크림 */
const CLASS_RULES: Array<[RegExp, string]> = [
  [/시장|상가|상업|장터/, COLLAGE.navy],
  [/현대|근대|모더|주택|주거|아파트/, COLLAGE.red],
  [/공공|시민|행정|청사|도서관|학교|교육|복지|청소년/, COLLAGE.green],
  [/공간|복합|광장|전시|공원|도시|거리|문화/, COLLAGE.teal],
  [/디테일|상세|부재|재료|창호|계단|마감/, COLLAGE.orange],
];
/** 상태 꼬리표 색: 음성 메모가 붙은 서류철 / 출력 바구니에 담긴 서류철 */
export const VOICE_TONE = COLLAGE.gold;
export const PRINT_TONE = COLLAGE.ink;

/** 분류 색 후보 (맨 끝 크림 = 분류 없음 기본색) */
export const FOLDER_TONES = [COLLAGE.navy, COLLAGE.red, COLLAGE.green, COLLAGE.teal, COLLAGE.orange, COLLAGE.sand, COLLAGE.cream] as const;

/** 분류 이름(청구기호의 540.○○) → 늘 같은 색. 분류가 없으면 기본 크림, 낯선 새 분류는 이름으로 정한 색 */
export function folderTone(className: string | null | undefined, _order?: readonly string[]): string {
  if (!className) return COLLAGE.cream;
  const hit = CLASS_RULES.find(([re]) => re.test(className))?.[1];
  if (hit) return hit;
  let h = 0;
  for (const ch of className) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return FOLDER_TONES[h % (FOLDER_TONES.length - 1)]!;
}

/** 이 바탕색 위에서 읽히는 글자색 */
export function inkOn(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const lin = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return L < 0.28 ? '#FAFAF8' : '#111111';
}
/** 탭·꼬리표 CSS 변수 한 벌 */
export const toneVars = (hex: string) => ({ '--fc': hex, '--fci': inkOn(hex) });

/** 색인 탭 자리: 4칸 계단 (0, 1, 2, 3, 0 …) → 왼쪽에서 % */
export const tabStep = (i: number) => (i % 4) * 22;

/**
 * 손을 올린 서류철(hover) 아래 것들을 얼마나 내릴지 (px).
 * 고른 것 위쪽은 그대로, 아래쪽은 모두 reveal 만큼 내려가서 고른 서류철의 속(표지 사진·초록)이 보인다.
 */
export function fanOffset(i: number, hover: number | null, reveal: number): number {
  if (hover === null || i <= hover) return 0;
  return reveal;
}

/** 검색어로 서류철 거르기 (청구기호 · 제목 · 분류 · 초록 · 디테일 · 메모 · 현장 음성 받아쓰기) */
export function matchFolder(
  b: { title: string; callNumber: string | null; className: string | null; memo?: string; dossier: { abstract: string[]; details: string[]; location: string; transcript?: string } | null },
  q: string,
): boolean {
  const words = q.normalize('NFC').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = [b.title, b.callNumber, b.className, b.memo, b.dossier?.location, b.dossier?.transcript, ...(b.dossier?.abstract ?? []), ...(b.dossier?.details ?? [])].filter(Boolean).join(' ').normalize('NFC').toLowerCase();
  return words.every((w) => hay.includes(w));
}
