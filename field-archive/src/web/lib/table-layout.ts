/**
 * 01 TABLE — 큰 작업 테이블 위에 프로젝트(폴더)마다 사진 더미를 하나씩 쏟아 놓는다.
 * 더미는 칸을 대충 따르되 어긋나 있고, 이웃 더미와 가장자리가 겹쳐 섞인다.
 * 같은 사진은 언제나 같은 자리·각도 (사진 이름에서 정해지는 값) — 다시 그려도 테이블이 흔들리지 않는다.
 */
import { unitHash } from './pile';

export interface TableProject {
  id: string;
  /** 사진마다 고정된 이름 (사진 id) */
  keys: readonly string[];
}

export interface TableItem {
  projectId: string;
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rot: number;
  z: number;
}

export interface TablePile {
  id: string;
  cx: number;
  cy: number;
  r: number;
  /** 이름표 자리 (더미 아래 왼쪽) */
  labelX: number;
  labelY: number;
  /** 더미에 실제로 올린 사진 수 / 전체 */
  shown: number;
  total: number;
}

export const TABLE_MAX_ROT = 14;

/** 카드 크기: 넓은 화면일수록 조금 크게 */
export const tableCardWidth = (width: number) => (width >= 1100 ? 150 : width >= 700 ? 132 : 104);

/**
 * @param projects 테이블에 올릴 프로젝트 (순서대로 왼쪽 위부터)
 * @param width 테이블 너비 (px)
 * @param maxPerPile 더미 하나에 올릴 최대 사진 수 (나머지는 패널에서)
 */
export function tableLayout(projects: readonly TableProject[], width: number, maxPerPile = 14, aspect = 1.3): { piles: TablePile[]; items: TableItem[]; height: number } {
  const W = Math.max(260, width);
  const w = tableCardWidth(W);
  const h = Math.round(w / aspect);
  const cellW = w * 2.15;
  const cols = Math.max(1, Math.floor(W / cellW));
  const slotW = W / cols;
  const cellH = h * 2.35;
  const piles: TablePile[] = [];
  const items: TableItem[] = [];
  let bottom = 0;
  const n = projects.length;

  projects.forEach((p, i) => {
    const row = Math.floor(i / cols);
    const col = i % cols;
    const shown = Math.min(p.keys.length, maxPerPile);
    const r = w * 0.18 + w * 0.13 * Math.sqrt(Math.max(1, shown));
    const jx = (unitHash(p.id, 11) - 0.5) * slotW * 0.3;
    const jy = (unitHash(p.id, 12) - 0.5) * cellH * 0.22;
    const stagger = row % 2 && cols > 1 ? slotW * 0.22 : 0;
    const cx = Math.min(W - w * 0.6 - r * 0.4, Math.max(w * 0.6 + r * 0.4, (col + 0.5) * slotW + jx + stagger));
    const cy = h * 0.95 + row * cellH + cellH * 0.42 + jy;
    for (let k = 0; k < shown; k++) {
      const key = p.keys[k]!;
      const ang = k * 2.399963 + unitHash(key, 21) * 0.7;
      const dist = r * Math.sqrt((k + 0.4) / shown) * (0.75 + unitHash(key, 22) * 0.4);
      const x = Math.round(Math.min(W - w - 6, Math.max(6, cx + Math.cos(ang) * dist - w / 2)));
      const y = Math.round(Math.max(6, cy + Math.sin(ang) * dist * 0.72 - h / 2));
      const rot = Math.round((unitHash(key, 23) * 2 - 1) * TABLE_MAX_ROT * 10) / 10;
      // 층 섞기: 모든 더미의 k 번째 사진이 같은 층 → 이웃 더미와 겹치는 곳에서 서로 끼어든다
      const z = 10 + (shown - 1 - k) * (n + 1) + i;
      items.push({ projectId: p.id, key, x, y, w, h, rot, z });
      bottom = Math.max(bottom, y + h);
    }
    const labelY = Math.round(cy + r * 0.72 + h / 2 + 10);
    piles.push({ id: p.id, cx: Math.round(cx), cy: Math.round(cy), r: Math.round(r), labelX: Math.round(Math.max(6, cx - w * 0.75)), labelY, shown, total: p.keys.length });
    bottom = Math.max(bottom, labelY + 24);
  });
  return { piles, items, height: Math.round(bottom + 30) };
}
