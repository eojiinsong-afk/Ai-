/**
 * 13단계 서류철 더미 (DOM 없음, 시험 가능) — 분류마다 종이 색, 색인 탭 위치, 손을 올리면 아래 서류철이 벌어지는 거리.
 */

/** 서류철 종이 색 (참고 3: 파란 서류철 · 분홍 발췌 · 노란 영수증 · 마닐라) — 글자는 늘 #111111 */
export const FOLDER_TONES = ['#E8E1CC', '#A9BEDD', '#F0CFD3', '#F3EDB8', '#D9DED2', '#DCDCD6'] as const;

/** 분류 이름 → 늘 같은 종이 색 (미분류는 회색) */
export function folderTone(className: string | null | undefined): string {
  if (!className) return FOLDER_TONES[FOLDER_TONES.length - 1]!;
  let h = 0;
  for (const ch of className) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return FOLDER_TONES[h % (FOLDER_TONES.length - 1)]!;
}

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

/** 검색어로 서류철 거르기 (청구기호 · 제목 · 분류 · 초록 · 디테일 · 메모) */
export function matchFolder(
  b: { title: string; callNumber: string | null; className: string | null; memo?: string; dossier: { abstract: string[]; details: string[]; location: string } | null },
  q: string,
): boolean {
  const words = q.normalize('NFC').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = [b.title, b.callNumber, b.className, b.memo, b.dossier?.location, ...(b.dossier?.abstract ?? []), ...(b.dossier?.details ?? [])].filter(Boolean).join(' ').normalize('NFC').toLowerCase();
  return words.every((w) => hay.includes(w));
}
