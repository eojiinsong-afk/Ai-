/**
 * 01 → 레코드 검토 화면의 '사진 더미' 배치: 책상 위에 막 쏟아 놓은 인화지처럼
 * 칸을 대충 따르되 조금씩 비뚤고(회전), 어긋나고(오프셋), 서로 겹친다.
 * 같은 사진은 언제나 같은 자리·같은 각도 (사진 이름에서 정해지는 값) — 다시 그려도 더미가 흔들리지 않는다.
 */

/** 글자 → 0 이상 1 미만의 고정된 수 (FNV-1a) */
export function unitHash(s: string, salt = 0): number {
  let h = (2166136261 ^ salt) >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  // 한 번 더 섞기 (비슷한 이름끼리 값이 몰리지 않게)
  h ^= h >>> 15;
  h = Math.imul(h, 2246822507) >>> 0;
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

export interface PileItem {
  /** 카드 왼쪽 위 (px) */
  x: number;
  y: number;
  w: number;
  h: number;
  /** 기울기 (도) */
  rot: number;
  /** 쌓인 순서 (클수록 위) */
  z: number;
}

export const PILE_MAX_ROT = 9;

/** 너비에 따른 칸 수 */
export const pileCols = (width: number) => (width >= 1000 ? 5 : width >= 720 ? 4 : width >= 460 ? 3 : 2);

/**
 * @param keys 사진마다 고정된 이름 (사진 id 나 파일 이름)
 * @param width 더미를 펼칠 너비 (px)
 */
export function pileLayout(keys: readonly string[], width: number, aspect = 1.3): { items: PileItem[]; height: number } {
  const W = Math.max(200, width);
  const cols = pileCols(W);
  const slot = W / cols;
  const w = Math.round(slot * 1.04); // 칸보다 조금 커서 옆 사진과 겹친다
  const h = Math.round(w / aspect);
  const rowH = h * 0.74; // 위아래로도 겹친다
  const pad = Math.round(h * 0.12); // 기울어진 모서리가 잘리지 않게
  let bottom = 0;
  const items = keys.map((key, i) => {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const jx = (unitHash(key, 1) - 0.5) * slot * 0.34;
    const jy = (unitHash(key, 2) - 0.5) * rowH * 0.36;
    const stagger = r % 2 ? slot * 0.18 : 0;
    const cx = (c + 0.5) * slot + jx + stagger;
    const edge = Math.round(w * 0.05); // 기울어진 모서리가 판 밖으로 잘리지 않게
    const x = Math.round(Math.min(W - w - edge, Math.max(edge, cx - w / 2)));
    const y = Math.round(pad + r * rowH + jy + rowH * 0.18);
    const rot = Math.round((unitHash(key, 3) * 2 - 1) * PILE_MAX_ROT * 10) / 10;
    // 대체로 나중 사진이 위에, 가끔 섞인다
    const z = 10 + i * 2 + (unitHash(key, 4) > 0.7 ? -3 : 0);
    bottom = Math.max(bottom, y + h);
    return { x, y, w, h, rot, z };
  });
  return { items, height: Math.round(bottom + pad * 2) };
}
