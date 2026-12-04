import fs from 'node:fs';
import path from 'node:path';

/** ./data 안에 자동으로 만드는 칸 */
export const DATA_SUBDIRS = [
  'images', // 변환된 원본 WebP (책별 하위 폴더)
  'thumbs', // 썸네일
  'exports', // 생성된 PDF
  'eval/samples', // 정확도 시험용 사진
  'eval/reports', // 정확도 시험 결과
  'tmp', // 업로드 임시 파일
  'demo-snapshot', // 시연용 복원 지점
] as const;

/** data 폴더와 하위 칸을 만들고, 쓰기 가능한지 확인한다. 이미 있으면 그대로 둔다. */
export function ensureDataDir(dataDir: string): void {
  for (const sub of ['', ...DATA_SUBDIRS]) {
    fs.mkdirSync(path.join(dataDir, sub), { recursive: true });
  }
  const probe = path.join(dataDir, 'tmp', `.write-test-${process.pid}`);
  try {
    fs.writeFileSync(probe, 'ok');
    fs.rmSync(probe);
  } catch (err) {
    throw new Error(`data 폴더에 파일을 쓸 수 없습니다 (${dataDir}): ${(err as Error).message}`);
  }
}
