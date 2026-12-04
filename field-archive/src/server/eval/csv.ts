/**
 * 표 파일(CSV) 읽기·쓰기 — Numbers·엑셀에서 한글이 깨지지 않게 저장한다.
 *  - 쓸 때: UTF-8 + 맨 앞 표시(BOM) → 엑셀이 한글을 바로 알아봄
 *  - 읽을 때: UTF-8 이 아니면(엑셀 기본 저장) 한국어 옛 인코딩(EUC-KR)으로 다시 읽음
 *  - 칸 안의 쉼표·따옴표·줄바꿈 지원
 */

export function decodeCsvBytes(bytes: Uint8Array): string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('euc-kr').decode(bytes);
  }
  return text.replace(/^﻿/, '');
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  // 엑셀이 세미콜론이나 탭으로 저장한 경우도 받아 준다 (첫 줄 기준)
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const delim = [',', ';', '\t'].sort((a, b) => firstLine.split(b).length - firstLine.split(a).length)[0]!;

  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === '') {
      quoted = true;
    } else if (c === delim) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  // 완전히 빈 줄은 버린다
  return rows.filter((r) => r.some((f) => f.trim() !== ''));
}

const needsQuote = (s: string) => /[",\r\n]/.test(s) || /^\s|\s$/.test(s);

export function toCsv(rows: string[][]): string {
  const body = rows.map((r) => r.map((f) => (needsQuote(f) ? `"${f.replace(/"/g, '""')}"` : f)).join(',')).join('\r\n');
  return `﻿${body}\r\n`;
}
