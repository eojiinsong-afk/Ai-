/**
 * 파일 종류 알아보기 — 확장자가 아니라 파일 앞부분 내용으로 판별한다.
 * (이름이 .JPG 여도 실제로는 HEIC 인 아이폰 파일 등)
 */

export type ImageKind = 'jpeg' | 'png' | 'webp' | 'heic';

export const SUPPORTED_LABEL = 'JPG, PNG, WebP, HEIC, HEIF';

export type DetectResult =
  | { supported: true; kind: ImageKind; mime: string }
  | { supported: false; reason: string; category: 'video' | 'sidecar' | 'image' | 'other' };

const MIME: Record<ImageKind, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
};

/** HEIC/HEIF 계열 브랜드 (HEVC 기반 사진) */
const HEIC_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'hevm', 'hevs']);
/** 동영상 계열 브랜드 (아이폰 .MOV, 라이브 포토 영상 등) */
const VIDEO_BRANDS = new Set(['qt  ', 'isom', 'iso2', 'mp41', 'mp42', 'avc1', 'M4V ', 'M4A ', '3gp4', '3gp5', 'dash']);

const ascii = (b: Uint8Array, start: number, end: number) => String.fromCharCode(...b.subarray(start, end));

function startsWith(b: Uint8Array, sig: number[], offset = 0): boolean {
  if (b.length < offset + sig.length) return false;
  return sig.every((v, i) => b[offset + i] === v);
}

/** ftyp 상자의 주 브랜드와 호환 브랜드 목록 */
function ftypBrands(b: Uint8Array): string[] | null {
  if (b.length < 16 || ascii(b, 4, 8) !== 'ftyp') return null;
  const size = Math.min(((b[0]! << 24) | (b[1]! << 16) | (b[2]! << 8) | b[3]!) >>> 0, b.length);
  const brands = [ascii(b, 8, 12)];
  for (let i = 16; i + 4 <= size; i += 4) brands.push(ascii(b, i, i + 4));
  return brands;
}

export function detectImage(bytes: Uint8Array, filename = ''): DetectResult {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return { supported: true, kind: 'jpeg', mime: MIME.jpeg };
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { supported: true, kind: 'png', mime: MIME.png };
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP')
    return { supported: true, kind: 'webp', mime: MIME.webp };

  const brands = ftypBrands(bytes);
  if (brands) {
    if (brands.some((br) => HEIC_BRANDS.has(br))) return { supported: true, kind: 'heic', mime: MIME.heic };
    if (brands.some((br) => br === 'avif' || br === 'avis'))
      return { supported: false, category: 'image', reason: 'AVIF 사진은 아직 지원하지 않습니다' };
    if (brands.some((br) => VIDEO_BRANDS.has(br)))
      return { supported: false, category: 'video', reason: '동영상 파일입니다 (라이브 포토 영상 포함)' };
    // mif1 만 있는 HEIF (드묾) — 사진으로 시도
    if (brands.includes('mif1') || brands.includes('msf1')) return { supported: true, kind: 'heic', mime: 'image/heif' };
  }

  const lower = filename.toLowerCase();
  if (lower.endsWith('.aae') || ascii(bytes, 0, Math.min(bytes.length, 64)).includes('<?xml'))
    return { supported: false, category: 'sidecar', reason: '사진 편집 기록 파일입니다' };
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) return { supported: false, category: 'image', reason: 'GIF 는 지원하지 않습니다' };
  if (startsWith(bytes, [0x49, 0x49, 0x2a, 0x00]) || startsWith(bytes, [0x4d, 0x4d, 0x00, 0x2a]))
    return { supported: false, category: 'image', reason: 'TIFF/RAW 파일은 지원하지 않습니다' };
  if (lower === '.ds_store' || lower.endsWith('/.ds_store') || lower.startsWith('._'))
    return { supported: false, category: 'sidecar', reason: '맥 시스템 파일입니다' };

  return { supported: false, category: 'other', reason: `사진 파일이 아닙니다 (지원 형식: ${SUPPORTED_LABEL})` };
}

/** 폴더를 통째로 올렸을 때 건너뛴 파일을 한 줄로 요약: "3개 건너뜀 (동영상 2, 편집 기록 1)" */
export function summarizeSkipped(results: DetectResult[]): string | null {
  const skipped = results.filter((r): r is Extract<DetectResult, { supported: false }> => !r.supported);
  if (skipped.length === 0) return null;
  const label: Record<string, string> = { video: '동영상', sidecar: '편집 기록·시스템 파일', image: '지원하지 않는 사진', other: '기타' };
  const counts = new Map<string, number>();
  for (const s of skipped) counts.set(s.category, (counts.get(s.category) ?? 0) + 1);
  const parts = [...counts].map(([cat, n]) => `${label[cat]} ${n}`);
  return `${skipped.length}개 건너뜀 (${parts.join(', ')})`;
}
