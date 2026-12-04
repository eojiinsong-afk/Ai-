import fs from 'node:fs';
import path from 'node:path';
import type { Vocabulary } from '../vocab/vocabulary';
import { htmlReport } from './report';
import type { EvalReport } from './runner';

export const evalPaths = (dataDir: string) => {
  const root = path.join(dataDir, 'eval');
  return {
    root,
    samples: path.join(root, 'samples'),
    answerKey: path.join(root, 'expected.csv'),
    reports: path.join(root, 'reports'),
  };
};

/** 보고서 저장: 날짜시각.html / .json + latest.html. 돌려주는 값: html 경로 */
export function saveReport(reportsDir: string, report: EvalReport, vocab: Vocabulary): { html: string; latest: string; json: string } {
  fs.mkdirSync(reportsDir, { recursive: true });
  const stamp = report.startedAt.replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const html = path.join(reportsDir, `${stamp}.html`);
  const json = path.join(reportsDir, `${stamp}.json`);
  const latest = path.join(reportsDir, 'latest.html');
  const page = htmlReport(report, vocab);
  fs.writeFileSync(html, page);
  fs.writeFileSync(latest, page);
  const slim = { ...report, photos: report.photos.map(({ thumbnailBase64: _t, ...rest }) => rest) };
  fs.writeFileSync(json, JSON.stringify(slim, null, 2));
  return { html, latest, json };
}
