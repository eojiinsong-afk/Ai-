/** 18단계: 검색어가 들어 있는 대목만 잘라 보여 주기 (현장 음성 받아쓰기 · 초록 등) — 순수 계산 */
export interface Snippet {
  pre: string;
  hit: string;
  post: string;
}

const norm = (s: string) => s.normalize('NFC').toLowerCase();

/** 검색어 낱말마다 처음 나오는 곳 둘레 ±pad 글자. 맞는 데가 없으면 빈 배열 */
export function snippetsOf(text: string, q: string, max = 2, pad = 22): Snippet[] {
  const src = text.normalize('NFC');
  const low = norm(src);
  const out: Snippet[] = [];
  let lastEnd = -1;
  for (const term of norm(q).split(/\s+/).filter(Boolean)) {
    const at = low.indexOf(term);
    if (at < 0 || at < lastEnd) continue;
    const from = Math.max(0, at - pad);
    const end = Math.min(src.length, at + term.length + pad);
    out.push({ pre: `${from > 0 ? '…' : ''}${src.slice(from, at)}`, hit: src.slice(at, at + term.length), post: `${src.slice(at + term.length, end)}${end < src.length ? '…' : ''}` });
    lastEnd = end;
    if (out.length >= max) break;
  }
  return out;
}
