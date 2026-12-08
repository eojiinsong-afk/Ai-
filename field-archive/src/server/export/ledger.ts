/**
 * 9단계: 기록대장 CSV — 엑셀에서 한글이 깨지지 않게 UTF-8 BOM + 줄바꿈 CRLF.
 */
import type { Book } from '../db/repo/books';

export const LEDGER_HEADERS = ['청구기호', '접수일', '분류', '대상지명', '소재지', '구조·물성', '공간·동선', '변형·사용흔적', '채집 디테일', '3줄 초록', '음성 원문'] as const;

const cell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);

export function ledgerRow(b: Book): string[] {
  const d = b.dossier;
  const region = (b.locationAddress as { region?: string } | null)?.region ?? '';
  return [
    b.callNumber ?? '',
    b.createdAt.slice(0, 10),
    b.className ? `540.${b.className}` : '',
    d?.title || b.title,
    d?.location || region,
    d?.structure ?? '',
    d?.circulation ?? '',
    d?.alteration ?? '',
    (d?.details ?? []).join(' · '),
    (d?.abstract ?? []).join('\n'),
    d?.transcript ?? '',
  ];
}

export function ledgerCsv(books: readonly Book[]): string {
  const lines = [LEDGER_HEADERS as readonly string[], ...books.map(ledgerRow)].map((r) => r.map(cell).join(','));
  return `﻿${lines.join('\r\n')}\r\n`;
}

/** 내려받기 파일 이름 */
export const ledgerFileName = (now = new Date()) => `ARCHIVIST_기록대장_${now.toISOString().slice(0, 10)}.csv`;
