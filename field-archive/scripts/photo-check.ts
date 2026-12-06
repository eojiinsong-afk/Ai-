/**
 * npm run photo:check <사진 또는 폴더> [...]
 * 사진을 처리해 보고 결과를 표로 보여 준다. 변환된 사진은 data/tmp/photo-check/ 에 저장해
 * 직접 열어 똑바로 섰는지 눈으로 확인할 수 있다. (data 에 등록되지는 않음)
 */
import fs from 'node:fs';
import path from 'node:path';
import { ConfigError, loadConfig } from '../src/server/config';
import { ensureDataDir } from '../src/server/data-dir';
import { summarizeSkipped, detectImage, type DetectResult } from '../src/server/images/detect';
import { processPhoto, UnsupportedFileError } from '../src/server/images/pipeline';
import { GPS_NOTE_TEXT, type GpsNote, summarizeGpsNotes } from '../src/server/images/gps-note';

const kb = (n: number) =>
  n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : n >= 1024 ? `${Math.round(n / 1024)}KB` : `${n}B`;
const ORIENTATION_LABEL: Record<number, string> = {
  1: '그대로',
  2: '좌우 뒤집힘',
  3: '180° 회전',
  4: '상하 뒤집힘',
  5: '뒤집힘+90°',
  6: '90° 회전(세로 사진)',
  7: '뒤집힘+270°',
  8: '270° 회전(세로 사진)',
};

function collect(inputs: string[]): string[] {
  const files: string[] = [];
  for (const input of inputs) {
    const p = path.resolve(input.replace(/^~(?=$|\/)/, process.env.HOME ?? '~'));
    if (!fs.existsSync(p)) {
      console.log(`  ✘ 찾을 수 없음: ${input}`);
      continue;
    }
    if (fs.statSync(p).isDirectory()) {
      for (const f of fs.readdirSync(p).sort()) {
        const full = path.join(p, f);
        if (fs.statSync(full).isFile()) files.push(full);
      }
    } else files.push(p);
  }
  return files;
}

async function main() {
  const inputs = process.argv.slice(2);
  if (inputs.length === 0) {
    console.log('\n사용법: npm run photo:check ~/Desktop/IMG_1234.HEIC   (여러 장, 폴더도 가능)\n');
    process.exitCode = 1;
    return;
  }
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    console.error(err instanceof ConfigError ? err.message : err);
    process.exitCode = 1;
    return;
  }
  ensureDataDir(config.dataDir);
  const outDir = path.join(config.dataDir, 'tmp', 'photo-check');
  fs.mkdirSync(outDir, { recursive: true });

  const files = collect(inputs);
  const detections: DetectResult[] = [];
  let ok = 0;
  const notes: GpsNote[] = [];
  console.log(`\n사진 처리 확인 — ${files.length}개 파일\n`);

  for (const file of files) {
    const name = path.basename(file);
    const bytes = fs.readFileSync(file);
    detections.push(detectImage(bytes, name));
    try {
      const r = await processPhoto(bytes, name, {
        storeMaxPx: config.image.storeMaxPx,
        thumbPx: config.image.thumbPx,
        webpQuality: config.image.webpQuality,
        heicDecoder: config.image.heicDecoder,
        tmpDir: path.join(config.dataDir, 'tmp'),
      });
      if (r.status !== 'processed') continue;
      const base = name.replace(/\.[^.]+$/, '');
      const outFile = path.join(outDir, `${base}.webp`);
      fs.writeFileSync(outFile, r.image);
      fs.writeFileSync(path.join(outDir, `${base}.thumb.webp`), r.thumbnail.data);
      ok++;

      const m = r.metadata;
      notes.push(m.gpsNote);
      const when = m.capturedAt ? `${m.capturedAt.replace('T', ' ')}${m.capturedOffset ? ` (${m.capturedOffset})` : ''}` : '없음';
      const where = m.gps ? `${m.gps.lat}, ${m.gps.lng}${m.gps.alt !== null ? ` · 고도 ${m.gps.alt}m` : ''}` : '없음';
      const orig = m.originalWidth ? `${m.originalWidth}×${m.originalHeight} → ` : '';
      console.log(`■ ${name}`);
      console.log(`   종류      ${m.sourceKind.toUpperCase()} (변환: ${m.decoder})${m.model ? ` · ${m.make ?? ''} ${m.model}`.replace('  ', ' ') : ''}`);
      console.log(`   촬영 시각  ${when}`);
      console.log(`   위치      ${where}`);
      if (!m.gps) console.log(`   위치 진단  ${m.gpsNote !== 'ok' ? GPS_NOTE_TEXT[m.gpsNote].short : '?'}${m.gpsRaw ? ` · 원본 값: ${m.gpsRaw}` : ''}`);
      else if (m.gpsRaw) console.log(`   원본 값    ${m.gpsRaw}`);
      console.log(`   회전      ${ORIENTATION_LABEL[m.orientation] ?? m.orientation} → 똑바로 세움`);
      console.log(`   크기      ${orig}${r.width}×${r.height} (썸네일 ${r.thumbnail.width}×${r.thumbnail.height})`);
      console.log(`   용량      ${kb(r.originalBytes)} → ${kb(r.outputBytes)} (${Math.round((r.outputBytes / r.originalBytes) * 100)}%)`);
      console.log(`   대표 색   ${r.dominantColors.map((c) => `${c.hex} ${Math.round(c.ratio * 100)}%`).join(' · ')}`);
      console.log(`   처리 시간  ${(r.timings.total / 1000).toFixed(2)}초 (풀기 ${r.timings.decode}ms · 저장본 ${r.timings.render}ms)`);
      for (const w of r.warnings) console.log(`   ! ${w.message}`);
      console.log(`   → 결과 사진: ${outFile}\n`);
    } catch (err) {
      if (err instanceof UnsupportedFileError) continue;
      console.log(`■ ${name}\n   ✘ ${(err as Error).message}\n`);
    }
  }

  const skipped = summarizeSkipped(detections);
  console.log(`완료: ${ok}장 처리${skipped ? ` · ${skipped}` : ''}`);
  const missing = notes.filter((n): n is Exclude<GpsNote, 'ok'> => n !== 'ok');
  if (notes.length) {
    console.log(`위치: ${notes.length - missing.length}/${notes.length}장 읽음${missing.length ? ` · 없음 — ${summarizeGpsNotes(missing)}` : ''}`);
    for (const n of new Set(missing)) console.log(`   · ${GPS_NOTE_TEXT[n].short}: ${GPS_NOTE_TEXT[n].long}`);
  }
  console.log(`결과 사진 폴더: ${outDir}\n`);
}

main().catch((err) => {
  console.error('예상치 못한 오류:', err);
  process.exitCode = 1;
});
