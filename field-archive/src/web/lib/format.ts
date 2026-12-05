import { ERROR_HINT, ERROR_LABEL, errorCodeFromStored } from '../../server/ai/errors';
import type { Photo } from './api';

/** 'YYYY-MM-DDTHH:mm:ss' → '3월 14일 10:02' */
export function shotTime(capturedAt: string | null): string {
  if (!capturedAt) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(capturedAt);
  if (!m) return '';
  return `${Number(m[2])}월 ${Number(m[3])}일 ${m[4]}:${m[5]}`;
}

export function dateLabel(d: Date | null): string {
  if (!d) return '';
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
}

export const ymOf = (d: Date) => `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}`;

export const extOf = (name: string) => (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? '').toUpperCase();

/** 실패 이유 짧은 이름과 도움말 */
export function failureInfo(p: Pick<Photo, 'analysisError'>): { label: string; hint: string } {
  const code = errorCodeFromStored(p.analysisError);
  return code ? { label: ERROR_LABEL[code], hint: ERROR_HINT[code] } : { label: '실패', hint: '다시 시도해 주세요' };
}

export function bytes(n: number): string {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))}KB`;
  return `${(n / 1024 / 1024).toFixed(1)}MB`;
}

/** 분야를 화면 라벨로: 건축 → ARCH, 전시 → EXHIBIT */
export const domainLabel = (d: string | null | undefined) => (d === '전시' ? 'EXHIBIT' : d === '건축' ? 'ARCH' : '—');
