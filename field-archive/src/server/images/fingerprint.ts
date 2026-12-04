import { createHash } from 'node:crypto';

/** 사진 지문: 원본 파일 내용 전체로 만든 고유 번호 (SHA-256, 16진수 64자). 1바이트만 달라도 바뀐다. */
export function fingerprint(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}
