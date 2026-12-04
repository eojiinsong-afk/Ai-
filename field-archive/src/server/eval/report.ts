/**
 * 시험 결과 보고서
 *  - 터미널: 조합별 요약표 + 사진별 나란히 비교
 *  - HTML: 사진 썸네일과 함께 조합별 결과를 나란히 (브라우저로 열기)
 */
import { normalizeKey, type Vocabulary } from '../vocab/vocabulary';
import { canonicalTags, DEFAULT_CRITERIA, judge, ocrSimilarity, type Verdict } from './metrics';
import type { ComboReport, EvalReport, EvalRun } from './runner';

// ── 터미널 ──

/** 화면 너비 (한글·전각은 2칸) */
export function displayWidth(s: string): number {
  let w = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    w += (c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6) ? 2 : 1;
  }
  return w;
}
const pad = (s: string, w: number) => s + ' '.repeat(Math.max(0, w - displayWidth(s)));
const truncate = (s: string, w: number) => {
  let out = '';
  for (const ch of s) {
    if (displayWidth(out + ch) > w - 1) return `${out}…`;
    out += ch;
  }
  return out;
};

const pct = (x: number | null) => (x === null ? '-' : `${Math.round(x * 100)}%`);
const sec = (x: number | null) => (x === null ? '-' : `${x.toFixed(1)}초`);
const mark = (v: Verdict) => (v === 'pass' ? '✔' : v === 'fail' ? '✘' : '');
const oneLine = (s: string) => s.replace(/\s*\n\s*/g, ' / ').trim();

export function summaryTable(report: EvalReport): string {
  const cols = ['조합', '평균', '최대', '예열', '분야', '태그 정확', '태그 찾음', '글자 일치', '실패'];
  const widths = [30, 9, 8, 8, 8, 10, 10, 10, 6];
  const lines = [cols.map((c, i) => pad(c, widths[i]!)).join(''), '─'.repeat(widths.reduce((a, b) => a + b, 0))];
  for (const c of report.combos) {
    if (c.skipped || !c.summary) {
      lines.push(`${pad(c.combo.label, widths[0]!)}건너뜀 — ${c.skipped}`);
      continue;
    }
    const s = c.summary;
    const j = judge(s);
    const cells = [
      c.combo.label,
      `${mark(j.speed)}${sec(s.avgSec)}`,
      sec(s.maxSec),
      sec(s.warmupSec),
      `${mark(j.domain)}${pct(s.domainAcc)}`,
      `${mark(j.tags)}${pct(s.tagPrecision)}`,
      pct(s.tagRecall),
      `${mark(j.ocr)}${pct(s.ocr)}`,
      `${s.failed}${s.parseErrors ? `(양식${s.parseErrors})` : ''}`,
    ];
    lines.push(cells.map((x, i) => pad(x, widths[i]!)).join(''));
  }
  return lines.join('\n');
}

function answerCounts(report: EvalReport) {
  const withAns = report.photos.filter((p) => p.expected);
  return {
    domain: withAns.filter((p) => p.expected!.domain).length,
    tags: withAns.filter((p) => p.expected!.tags.length).length,
    ocr: withAns.filter((p) => p.expected!.ocr).length,
  };
}

function runOf(c: ComboReport, file: string): EvalRun | undefined {
  return c.runs.find((r) => r.file === file);
}

export function comparisonText(report: EvalReport): string {
  const combos = report.combos.filter((c) => !c.skipped);
  const labelW = Math.max(12, ...combos.map((c) => displayWidth(c.combo.label))) + 2;
  const indent = ' '.repeat(labelW + 2);
  const out: string[] = [];
  for (const p of report.photos) {
    out.push(`\n■ ${p.file}  [${p.domain} · ${p.domainSource}]`);
    if (p.expected && (p.expected.tags.length || p.expected.ocr)) {
      const parts = [];
      if (p.expected.tags.length) parts.push(`태그 ${p.expected.tags.join(', ')}`);
      if (p.expected.ocr) parts.push(`글자 ${truncate(oneLine(p.expected.ocr), 50)}`);
      out.push(`  ${pad('정답', labelW)}${parts.join(' | ')}`);
    }
    for (const c of combos) {
      const r = runOf(c, p.file);
      if (!r) continue;
      if (!r.ok) {
        out.push(`  ${pad(c.combo.label, labelW)}✘ ${r.error}`);
        continue;
      }
      const res = r.result!;
      out.push(`  ${pad(c.combo.label, labelW)}${pad(sec(r.wallMs / 1000), 7)}${res.title || '(제목 없음)'}`);
      out.push(`${indent}태그 ${res.tags.join(', ') || '-'}${res.extraTags.length ? ` (+${res.extraTags.join(', ')})` : ''}`);
      if (res.ocrText) out.push(`${indent}글자 ${truncate(oneLine(res.ocrText), 60)}`);
    }
  }
  return out.join('\n');
}

export function terminalReport(report: EvalReport): string {
  const n = answerCounts(report);
  const head = [
    '',
    `━━ 결과 요약 ━━  사진 ${report.photos.length}장 · 정답지: 분야 ${n.domain}장 · 태그 ${n.tags}장 · 글자 ${n.ocr}장`,
    `합격 기준: 평균 ${DEFAULT_CRITERIA.maxAvgSec}초 이하 · 분야 ${DEFAULT_CRITERIA.minDomainAcc * 100}% · 태그 정확 ${DEFAULT_CRITERIA.minTagPrecision * 100}% · 글자 일치 ${DEFAULT_CRITERIA.minOcr * 100}% 이상 (✔ 합격 ✘ 미달, 정답지가 비면 표시 없음)`,
    '',
    summaryTable(report),
  ];
  if (n.tags + n.ocr === 0) {
    head.push('', '※ 정답지의 태그·글자 칸이 비어 있어 태그·글자 점수는 계산하지 않았습니다. 아래 비교표로 결과를 먼저 살펴보세요.');
  }
  const skipped = report.skippedFiles.length ? `\n\n건너뛴 파일: ${report.skippedFiles.map((s) => `${s.file} (${s.reason})`).join(', ')}` : '';
  return `${head.join('\n')}\n\n━━ 사진별 비교 ━━${comparisonText(report)}${skipped}\n`;
}

// ── HTML ──

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function htmlReport(report: EvalReport, vocab: Vocabulary): string {
  const combos = report.combos.filter((c) => !c.skipped);
  const n = answerCounts(report);
  const verdictCell = (v: Verdict, text: string) => `<td class="${v}">${esc(text)}</td>`;

  const summaryRows = report.combos
    .map((c) => {
      if (c.skipped || !c.summary) return `<tr><th>${esc(c.combo.label)}</th><td colspan="8" class="muted">건너뜀 — ${esc(c.skipped ?? '')}</td></tr>`;
      const s = c.summary;
      const j = judge(s);
      return `<tr><th>${esc(c.combo.label)}<small>${esc(c.combo.model)}</small></th>
        ${verdictCell(j.speed, sec(s.avgSec))}<td>${sec(s.maxSec)}</td><td>${sec(s.warmupSec)}</td>
        ${verdictCell(j.domain, pct(s.domainAcc))}${verdictCell(j.tags, pct(s.tagPrecision))}<td>${pct(s.tagRecall)}</td>
        ${verdictCell(j.ocr, pct(s.ocr))}<td>${s.failed}${s.parseErrors ? ` (양식 ${s.parseErrors})` : ''}</td></tr>`;
    })
    .join('\n');

  const photoRows = report.photos
    .map((p) => {
      const expectedKeys = new Set(canonicalTags(p.expected?.tags ?? [], vocab).map(normalizeKey));
      const hasExpectedTags = expectedKeys.size > 0;
      const tagChip = (t: string, extra = false) => {
        const cls = hasExpectedTags ? (expectedKeys.has(normalizeKey(vocab.canonical(t) ?? t)) ? 'hit' : 'miss') : '';
        return `<span class="chip ${cls}${extra ? ' extra' : ''}">${esc(t)}</span>`;
      };
      const cells = combos
        .map((c) => {
          const r = runOf(c, p.file);
          if (!r) return '<td class="muted">-</td>';
          if (!r.ok) return `<td class="err">✘ ${esc(r.error ?? '')}</td>`;
          const res = r.result!;
          const sim = p.expected?.ocr ? ocrSimilarity(res.ocrText, p.expected.ocr) : null;
          const domainBad = p.expected?.domain && res.domain !== p.expected.domain;
          return `<td>
            <div class="meta">${sec(r.wallMs / 1000)}${r.attempts > 1 ? ` · ${r.attempts}번 시도` : ''} · <span class="${domainBad ? 'bad' : ''}">${esc(res.domain)}</span></div>
            <div class="title">${esc(res.title || '(제목 없음)')}</div>
            <div>${res.tags.map((t) => tagChip(t)).join('')}${res.extraTags.map((t) => tagChip(t, true)).join('')}</div>
            ${res.description ? `<p class="desc">${esc(res.description)}</p>` : ''}
            ${res.ocrText ? `<pre>${esc(res.ocrText)}</pre>` : ''}
            ${sim !== null ? `<div class="meta">글자 일치 ${pct(sim)}</div>` : ''}
          </td>`;
        })
        .join('');
      const ans = p.expected;
      return `<tr>
        <th class="photo"><img src="data:image/webp;base64,${p.thumbnailBase64}" alt=""><div>${esc(p.file)}</div>
          <small>${esc(p.domain)} · ${esc(p.domainSource)}</small></th>
        <td class="answer">${ans && (ans.tags.length || ans.ocr || ans.domain) ? `${ans.domain ? `<div class="meta">${esc(ans.domain)}</div>` : ''}<div>${ans.tags.map((t) => `<span class="chip">${esc(t)}</span>`).join('')}</div>${ans.ocr ? `<pre>${esc(ans.ocr)}</pre>` : ''}${ans.note ? `<p class="desc">${esc(ans.note)}</p>` : ''}` : '<span class="muted">비어 있음</span>'}</td>
        ${cells}
      </tr>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="ko"><head><meta charset="utf-8"><title>AI 분석 시험 ${esc(report.startedAt)}</title>
<style>
  body { font: 14px/1.5 -apple-system, "Apple SD Gothic Neo", "Pretendard", sans-serif; color: #111; margin: 32px; background: #fff; }
  h1 { font-size: 22px; margin: 0 0 4px; } h2 { font-size: 16px; margin: 32px 0 8px; }
  .lead { color: #666; margin: 0 0 16px; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border-bottom: 1px solid #e5e5e2; padding: 10px 12px; text-align: left; vertical-align: top; }
  thead th { background: #f4f4f2; font-weight: 600; position: sticky; top: 0; }
  th small, .photo small { display: block; color: #666; font-weight: 400; }
  .summary td { white-space: nowrap; } .pass { color: #0a7d32; font-weight: 600; } .fail { color: #F23920; font-weight: 600; }
  .pass::before { content: "✔ "; } .fail::before { content: "✘ "; }
  .photo { width: 180px; } .photo img { width: 160px; border-radius: 4px; background: #f4f4f2; display: block; margin-bottom: 6px; }
  .answer { background: #fafaf8; min-width: 160px; }
  .title { font-weight: 600; margin: 2px 0 6px; }
  .chip { display: inline-block; border: 1px solid #ccc; border-radius: 99px; padding: 0 8px; margin: 0 4px 4px 0; font-size: 12px; }
  .chip.extra { border-style: dashed; } .chip.hit { border-color: #F23920; color: #F23920; } .chip.miss { color: #999; }
  .meta { color: #666; font-size: 12px; } .bad { color: #F23920; font-weight: 600; }
  .desc { color: #444; font-size: 13px; margin: 6px 0; }
  pre { white-space: pre-wrap; font: 12px/1.45 ui-monospace, Menlo, monospace; background: #f4f4f2; padding: 6px 8px; margin: 6px 0 0; max-height: 220px; overflow: auto; }
  .err { color: #F23920; } .muted { color: #999; }
</style></head><body>
<h1>AI 분석 시험 결과</h1>
<p class="lead">${esc(report.startedAt.replace('T', ' ').slice(0, 19))} · 사진 ${report.photos.length}장 · 정답지: 분야 ${n.domain} · 태그 ${n.tags} · 글자 ${n.ocr}장
 · 다홍 테두리 태그 = 정답과 일치, 점선 = 보조 태그</p>
<h2>조합별 요약</h2>
<table class="summary"><thead><tr><th>조합</th><th>평균</th><th>최대</th><th>예열</th><th>분야</th><th>태그 정확</th><th>태그 찾음</th><th>글자 일치</th><th>실패</th></tr></thead>
<tbody>${summaryRows}</tbody></table>
<p class="lead">합격 기준: 평균 ${DEFAULT_CRITERIA.maxAvgSec}초 이하 · 분야 ${DEFAULT_CRITERIA.minDomainAcc * 100}% · 태그 정확 ${DEFAULT_CRITERIA.minTagPrecision * 100}% · 글자 일치 ${DEFAULT_CRITERIA.minOcr * 100}% 이상</p>
<h2>사진별 비교</h2>
<table><thead><tr><th>사진</th><th>정답지</th>${combos.map((c) => `<th>${esc(c.combo.label)}</th>`).join('')}</tr></thead>
<tbody>${photoRows}</tbody></table>
${report.skippedFiles.length ? `<p class="lead">건너뛴 파일: ${report.skippedFiles.map((s) => esc(`${s.file} (${s.reason})`)).join(', ')}</p>` : ''}
</body></html>
`;
}
