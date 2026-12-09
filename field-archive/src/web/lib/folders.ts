/**
 * 13단계 서류철 더미 (DOM 없음, 시험 가능) — 분류마다 종이 색, 색인 탭 위치, 손을 올리면 아래 서류철이 벌어지는 거리.
 */

/** 17단계 팔레트 — 서류철 · 지도 핀 · 색인 칩 · 떠 있는 포스트잇이 모두 이 다섯 색만 쓴다 (글자는 늘 #111111) */
export const PALETTE = { blue: '#5B96F1', red: '#E35F5A', green: '#6ECB7B', yellow: '#FFE431', grey: '#D9D9D9' } as const;

/** 분류 색 4가지 (+ 미분류 회색이 맨 끝) */
export const FOLDER_TONES = [PALETTE.blue, PALETTE.red, PALETTE.green, PALETTE.yellow, PALETTE.grey] as const;
const CLASS_TONES = FOLDER_TONES.slice(0, -1);

/**
 * 분류 이름 → 늘 같은 색 (미분류는 회색).
 * order(서고 색인에 등재된 순서)를 주면 앞의 네 분류가 서로 다른 색을 갖는다 → 그다음부터 돌아가며.
 */
export function folderTone(className: string | null | undefined, order?: readonly string[]): string {
  if (!className) return PALETTE.grey;
  const i = order?.indexOf(className) ?? -1;
  if (i >= 0) return CLASS_TONES[i % CLASS_TONES.length]!;
  let h = 0;
  for (const ch of className) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return CLASS_TONES[h % CLASS_TONES.length]!;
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
