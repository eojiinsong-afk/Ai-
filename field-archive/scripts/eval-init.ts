/**
 * npm run eval:init — 시험 사진 목록으로 정답지(data/eval/expected.csv)를 만들거나 새 사진 줄을 추가한다.
 * 이미 적어 둔 줄은 그대로 둔다.
 */
import path from 'node:path';
import { ConfigError, loadConfig } from '../src/server/config';
import { ensureDataDir } from '../src/server/data-dir';
import { evalPaths } from '../src/server/eval';
import { listSamplePhotos, syncAnswerKey } from '../src/server/eval/answer-key';

function main() {
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    console.error(err instanceof ConfigError ? err.message : err);
    process.exitCode = 1;
    return;
  }
  ensureDataDir(config.dataDir);
  const p = evalPaths(config.dataDir);
  const photos = listSamplePhotos(p.samples);
  if (photos.length === 0) {
    console.log(`\n시험 사진이 없습니다. 아래 폴더에 사진 5~20장을 넣은 뒤 다시 실행해 주세요.\n  ${p.samples}\n  (하위 폴더 '건축', '전시' 로 나눠 넣으면 분야가 자동으로 채워집니다)\n`);
    return;
  }
  const r = syncAnswerKey(p.samples, p.answerKey);
  console.log(`\n정답지: ${p.answerKey}`);
  console.log(`  사진 ${r.total}장${r.added.length ? ` (새로 추가 ${r.added.length}장)` : ' (추가된 사진 없음)'}`);
  if (r.missing.length) console.log(`  ! 사진 폴더에 없는 줄: ${r.missing.join(', ')}`);
  console.log(`
정답지 채우는 법 (Numbers·엑셀로 열기, 빈칸이어도 시험은 돌아갑니다)
  분야         건축 또는 전시
  정답 태그     쉼표로 구분. 예) 노출콘크리트, 계단실, 천창  (동의어로 적어도 됨: 콘크리트 → 노출콘크리트)
  사진 속 글자  전시 캡션·서문 사진만, 보이는 글자 그대로 (선택)
  메모         자유

열기: open "${path.relative(process.cwd(), p.answerKey)}"
`);
}

main();
