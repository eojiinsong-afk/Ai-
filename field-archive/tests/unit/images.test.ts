import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import decode from 'heic-decode';
import sharp from 'sharp';
import exifr from 'exifr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { extractDominantColors, kMeansColors } from '../../src/server/images/colors';
import { decodeHeic, shouldUseSips } from '../../src/server/images/decode-heic';
import { detectImage, summarizeSkipped } from '../../src/server/images/detect';
import { diagnoseGps, parseExifDate, parseGps, readPhotoMetadata } from '../../src/server/images/exif';
import { summarizeGpsNotes } from '../../src/server/images/gps-note';
import { fingerprint } from '../../src/server/images/fingerprint';
import { extractHeifExif } from '../../src/server/images/heif-exif';
import { type ProcessOptions, type ProcessedPhoto, processPhoto, UnsupportedFileError } from '../../src/server/images/pipeline';

const FIXTURES = path.join(__dirname, '..', 'fixtures');
const HEIC_PORTRAIT = fs.readFileSync(path.join(FIXTURES, 'heic', 'portrait-rot6.heic'));
const HEIC_PLAIN = fs.readFileSync(path.join(FIXTURES, 'heic', 'landscape-noexif.heic'));

const RED = { r: 230, g: 40, b: 30 };
const BLUE = { r: 30, g: 60, b: 160 };

let tmpDir: string;
beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fa-img-'));
});
afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const baseOpts = (): ProcessOptions => ({
  storeMaxPx: 2560,
  thumbPx: 480,
  webpQuality: 82,
  heicDecoder: 'libheif',
  tmpDir,
});

async function processed(bytes: Buffer, name: string, opts: Partial<ProcessOptions> = {}): Promise<ProcessedPhoto> {
  const r = await processPhoto(bytes, name, { ...baseOpts(), ...opts });
  if (r.status !== 'processed') throw new Error('처리되지 않음');
  return r;
}

/** (x, y) 위치 색 */
async function pixelAt(image: Buffer, x: number, y: number) {
  const { data, info } = await sharp(image).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * info.channels;
  return { r: data[i]!, g: data[i + 1]!, b: data[i + 2]! };
}

const isRed = (c: { r: number; g: number; b: number }) => c.r > 170 && c.g < 110 && c.b < 110;
const isBlue = (c: { r: number; g: number; b: number }) => c.b > 110 && c.r < 100;

/** 똑바로 선 기준 그림: 가로 80×60, 왼쪽 위에 빨간 사각형 */
async function uprightTestImage(): Promise<Buffer> {
  return sharp({ create: { width: 80, height: 60, channels: 3, background: BLUE } })
    .composite([{ input: { create: { width: 24, height: 24, channels: 3, background: RED } }, left: 0, top: 0 }])
    .png()
    .toBuffer();
}

/**
 * 회전 방향 n 이 적힌 JPEG 만들기: 저장 픽셀은 '돌아간' 상태이고,
 * 회전 정보를 올바르게 적용해야만 빨간 사각형이 왼쪽 위로 온다.
 */
async function jpegWithOrientation(n: number): Promise<Buffer> {
  const upright = await uprightTestImage();
  // 회전 방향 n 의 역변환을 픽셀에 적용
  const rotateBy: Record<number, number> = { 1: 0, 2: 0, 3: 180, 4: 0, 5: 90, 6: 270, 7: 90, 8: 90 };
  let stored = await sharp(upright).rotate(rotateBy[n]!).png().toBuffer();
  if (n === 2 || n === 5) stored = await sharp(stored).flop().png().toBuffer();
  if (n === 4 || n === 7) stored = await sharp(stored).flip().png().toBuffer();
  return sharp(stored).jpeg({ quality: 95 }).withMetadata({ orientation: n }).toBuffer();
}

describe('파일 종류 알아보기', () => {
  it('JPG·PNG·WebP·HEIC 를 내용으로 알아본다', async () => {
    const img = sharp({ create: { width: 4, height: 4, channels: 3, background: BLUE } });
    expect(detectImage(await img.clone().jpeg().toBuffer())).toMatchObject({ supported: true, kind: 'jpeg' });
    expect(detectImage(await img.clone().png().toBuffer())).toMatchObject({ supported: true, kind: 'png' });
    expect(detectImage(await img.clone().webp().toBuffer())).toMatchObject({ supported: true, kind: 'webp' });
    expect(detectImage(HEIC_PORTRAIT)).toMatchObject({ supported: true, kind: 'heic' });
  });

  it('이름이 .JPG 여도 내용이 HEIC 면 HEIC 로 본다', () => {
    expect(detectImage(HEIC_PORTRAIT, 'IMG_0001.JPG')).toMatchObject({ supported: true, kind: 'heic' });
  });

  it('동영상·편집 기록·기타 파일은 이유와 함께 거절한다', () => {
    const mov = Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from('ftypqt  '), Buffer.from([0, 0, 0, 0]), Buffer.from('qt  ')]);
    expect(detectImage(mov, 'IMG_0001.MOV')).toMatchObject({ supported: false, category: 'video' });
    expect(detectImage(Buffer.from('<?xml version="1.0"?><plist/>'), 'IMG_0001.AAE')).toMatchObject({
      supported: false,
      category: 'sidecar',
    });
    expect(detectImage(Buffer.from('GIF89a......'))).toMatchObject({ supported: false, category: 'image' });
    expect(detectImage(Buffer.from('hello world'), 'memo.txt')).toMatchObject({ supported: false, category: 'other' });
  });

  it('건너뛴 파일을 한 줄로 요약한다', () => {
    const mov = Buffer.concat([Buffer.from([0, 0, 0, 16]), Buffer.from('ftypqt  '), Buffer.from([0, 0, 0, 0])]);
    const results = [
      detectImage(HEIC_PORTRAIT),
      detectImage(mov),
      detectImage(mov),
      detectImage(Buffer.from('<?xml?>'), 'a.AAE'),
    ];
    expect(summarizeSkipped(results)).toBe('3개 건너뜀 (동영상 2, 편집 기록·시스템 파일 1)');
    expect(summarizeSkipped([detectImage(HEIC_PORTRAIT)])).toBeNull();
  });
});

describe('사진 지문', () => {
  it('같은 내용이면 같은 번호, 1바이트만 달라도 다른 번호', () => {
    const a = Buffer.from(HEIC_PORTRAIT);
    const b = Buffer.from(HEIC_PORTRAIT);
    expect(fingerprint(a)).toBe(fingerprint(b));
    expect(fingerprint(a)).toMatch(/^[0-9a-f]{64}$/);
    b[b.length - 1] = b[b.length - 1]! ^ 0xff;
    expect(fingerprint(a)).not.toBe(fingerprint(b));
  });
});

describe('회전 바로 세우기 (8가지 방향)', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('회전 방향 %i → 빨간 사각형이 왼쪽 위, 가로 80×60', async (n) => {
    const jpg = await jpegWithOrientation(n);
    // 저장 픽셀이 실제로 돌아가 있는지 (5~8 은 세로로 저장됨)
    const raw = await sharp(jpg).metadata();
    expect(raw.orientation).toBe(n);
    expect(raw.width).toBe(n >= 5 ? 60 : 80);

    const r = await processed(jpg, `o${n}.jpg`);
    expect([r.width, r.height]).toEqual([80, 60]);
    expect([r.metadata.originalWidth, r.metadata.originalHeight]).toEqual([80, 60]);
    expect(isRed(await pixelAt(r.image, 6, 6))).toBe(true);
    expect(isBlue(await pixelAt(r.image, 73, 6))).toBe(true);
    expect(isBlue(await pixelAt(r.image, 6, 53))).toBe(true);
    expect(isBlue(await pixelAt(r.image, 73, 53))).toBe(true);
    // 저장본에는 회전 정보가 남지 않는다 (이미 픽셀에 반영)
    expect((await sharp(r.image).metadata()).orientation ?? 1).toBe(1);
  });
});

describe('HEIC', () => {
  it('아이폰식 세로 사진: 회전이 한 번만 적용된다 (두 번 돌지 않음)', async () => {
    const r = await processed(HEIC_PORTRAIT, 'IMG_0001.HEIC');
    expect(r.metadata.decoder).toBe('libheif');
    expect([r.width, r.height]).toEqual([48, 64]);
    expect(isRed(await pixelAt(r.image, 4, 4))).toBe(true);
    expect(isBlue(await pixelAt(r.image, 43, 4))).toBe(true);
    expect(isBlue(await pixelAt(r.image, 4, 59))).toBe(true);
  });

  it('사진 정보를 읽는다: 촬영 시각·시간대·위치·기종', async () => {
    const m = await readPhotoMetadata(HEIC_PORTRAIT, 'heic');
    expect(m).toMatchObject({
      capturedAt: '2026-03-14T10:21:05',
      capturedOffset: '+09:00',
      orientation: 6,
      make: 'Apple',
      model: 'iPhone 15 Pro',
      exifFound: true,
    });
    expect(m.gps?.lat).toBeCloseTo(37.5796, 4);
    expect(m.gps?.lng).toBeCloseTo(126.977, 4);
  });

  it('정보 덩어리를 직접 꺼내는 예비 장치가 동작한다', async () => {
    const tiff = extractHeifExif(HEIC_PORTRAIT);
    expect(tiff?.toString('latin1', 0, 2)).toBe('MM');
    expect(extractHeifExif(HEIC_PLAIN)).toBeNull();
    expect(extractHeifExif(Buffer.from('not a heic'))).toBeNull();
  });

  it('정보가 없는 사진은 빈칸과 안내 문구를 남긴다', async () => {
    const r = await processed(HEIC_PLAIN, 'plain.heic');
    expect([r.width, r.height]).toEqual([64, 48]);
    expect(r.metadata).toMatchObject({ capturedAt: null, gps: null, orientation: 1, exifFound: false });
    expect(r.warnings.map((w) => w.code)).toEqual(['no_captured_at', 'no_gps']);
  });

  it('맥에서는 sips 를 먼저 쓴다 (auto 설정)', () => {
    expect(shouldUseSips('auto', 'darwin')).toBe(true);
    expect(shouldUseSips('auto', 'linux')).toBe(false);
    expect(shouldUseSips('sips', 'linux')).toBe(true);
    expect(shouldUseSips('libheif', 'darwin')).toBe(false);
  });

  it('sips 로 변환하고, 임시 파일을 남기지 않는다', async () => {
    // sips 흉내: 입력 HEIC 를 풀어서 출력 TIFF 로 저장
    const runSips = vi.fn(async (args: string[]) => {
      const input = args[args.length - 3]!;
      const output = args[args.length - 1]!;
      const { width, height, data } = await decode({ buffer: fs.readFileSync(input) });
      const u8 = data instanceof ArrayBuffer ? new Uint8Array(data) : data;
      await sharp(Buffer.from(u8.buffer, u8.byteOffset, width * height * 4), { raw: { width, height, channels: 4 } })
        .tiff()
        .toFile(output);
    });
    const r = await processed(HEIC_PORTRAIT, 'IMG_0001.HEIC', { heicDecoder: 'sips', runSips });
    expect(r.metadata.decoder).toBe('sips');
    expect(runSips.mock.calls[0]![0].slice(0, 5)).toEqual(['-s', 'format', 'tiff', '-Z', '2560']);
    expect(isRed(await pixelAt(r.image, 4, 4))).toBe(true);
    expect(r.warnings.find((w) => w.code === 'heic_fallback')).toBeUndefined();
    expect(fs.readdirSync(tmpDir)).toEqual([]);
  });

  it('sips 가 실패하면 예비 해독기로 넘어가고 그 사실을 남긴다', async () => {
    const runSips = vi.fn(async () => {
      throw new Error('sips 변환 실패: 흉내낸 오류');
    });
    const r = await processed(HEIC_PORTRAIT, 'IMG_0001.HEIC', { heicDecoder: 'sips', runSips });
    expect(r.metadata.decoder).toBe('libheif');
    expect(r.warnings.find((w) => w.code === 'heic_fallback')?.message).toContain('흉내낸 오류');
    expect(isRed(await pixelAt(r.image, 4, 4))).toBe(true);
    expect(fs.readdirSync(tmpDir)).toEqual([]);
  });

  it('둘 다 실패하면 이유를 담아 알려 준다', async () => {
    const broken = Buffer.concat([HEIC_PORTRAIT.subarray(0, 200), Buffer.alloc(50)]);
    await expect(
      decodeHeic(broken, { setting: 'libheif', tmpDir, maxPx: 2560 }),
    ).rejects.toThrow('HEIC 사진을 열 수 없습니다');
  });

  it.runIf(process.platform === 'darwin')('[맥 전용] 실제 sips 로 세로 사진이 똑바로 선다', async () => {
    const r = await processed(HEIC_PORTRAIT, 'IMG_0001.HEIC', { heicDecoder: 'sips' });
    expect(r.metadata.decoder).toBe('sips');
    expect([r.width, r.height]).toEqual([48, 64]);
    expect(isRed(await pixelAt(r.image, 4, 4))).toBe(true);
  });
});

describe('크기·용량', () => {
  it('큰 사진은 긴 변 2560 / 썸네일 480 으로 줄인다', async () => {
    const big = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: BLUE } }).jpeg().toBuffer();
    const r = await processed(big, 'big.jpg');
    expect([r.width, r.height]).toEqual([2560, 1707]);
    expect([r.thumbnail.width, r.thumbnail.height]).toEqual([480, 320]);
    expect(r.mime).toBe('image/webp');
    expect((await sharp(r.image).metadata()).format).toBe('webp');
    expect(r.outputBytes).toBe(r.image.length);
    expect(r.originalBytes).toBe(big.length);
  });

  it('작은 사진은 키우지 않는다', async () => {
    const small = await sharp({ create: { width: 300, height: 200, channels: 3, background: BLUE } }).png().toBuffer();
    const r = await processed(small, 'small.png');
    expect([r.width, r.height]).toEqual([300, 200]);
    expect([r.thumbnail.width, r.thumbnail.height]).toEqual([300, 200]);
  });

  it('투명한 PNG 도 처리한다', async () => {
    const png = await sharp({ create: { width: 40, height: 40, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .png()
      .toBuffer();
    const r = await processed(png, 'alpha.png');
    expect(r.dominantColors[0]).toEqual({ hex: '#ffffff', ratio: 1 });
  });
});

describe('저장본에서 위치 정보 지우기', () => {
  it('원본에는 위치가 있지만 저장본·썸네일에는 없다', async () => {
    const withGps = await sharp(await uprightTestImage())
      .jpeg()
      .withExif({ IFD0: { Model: 'iPhone 15 Pro' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '37/1 34/1 4656/100', GPSLongitudeRef: 'E', GPSLongitude: '126/1 58/1 372/10' } })
      .toBuffer();
    expect((await exifr.gps(withGps))?.latitude).toBeCloseTo(37.5796, 3);

    const r = await processed(withGps, 'gps.jpg');
    for (const out of [r.image, r.thumbnail.data]) {
      expect((await sharp(out).metadata()).exif).toBeUndefined();
      expect(await exifr.gps(out).catch(() => undefined)).toBeUndefined();
    }
    // 정보는 결과 객체(데이터베이스로 갈 값)에만 남는다
    expect(r.metadata.model).toBe('iPhone 15 Pro');
    expect(r.metadata.gps?.lat).toBeCloseTo(37.5796, 3);
  });
});

describe('대표 색 3개', () => {
  async function bands() {
    // 빨강 50% · 파랑 30% · 흰색 20%
    return sharp({ create: { width: 100, height: 100, channels: 3, background: RED } })
      .composite([
        { input: { create: { width: 30, height: 100, channels: 3, background: BLUE } }, left: 50, top: 0 },
        { input: { create: { width: 20, height: 100, channels: 3, background: '#ffffff' } }, left: 80, top: 0 },
      ])
      .png()
      .toBuffer();
  }

  it('세 색과 비율을 많은 순서로 낸다', async () => {
    const colors = await extractDominantColors(await bands());
    expect(colors).toHaveLength(3);
    // 색 경계가 줄이는 과정에서 살짝 섞이므로 RGB 각 값 ±8 이내면 같은 색으로 본다
    const near = (hex: string, want: [number, number, number]) => {
      const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
      return v.every((x, i) => Math.abs(x - want[i]!) <= 8);
    };
    expect(near(colors[0]!.hex, [230, 40, 30])).toBe(true);
    expect(near(colors[1]!.hex, [30, 60, 160])).toBe(true);
    expect(near(colors[2]!.hex, [255, 255, 255])).toBe(true);
    expect(colors[0]!.ratio).toBeCloseTo(0.5, 1);
    expect(colors[1]!.ratio).toBeCloseTo(0.3, 1);
    expect(colors[2]!.ratio).toBeCloseTo(0.2, 1);
  });

  it('같은 사진은 항상 같은 결과', async () => {
    const img = await bands();
    expect(await extractDominantColors(img)).toEqual(await extractDominantColors(img));
  });

  it('단색 사진은 한 색만 낸다', () => {
    expect(kMeansColors(Array.from({ length: 50 }, () => [10, 20, 30] as [number, number, number]))).toEqual([
      { hex: '#0a141e', ratio: 1 },
    ]);
    expect(kMeansColors([])).toEqual([]);
  });

  it('처리 결과에 대표 색이 들어간다', async () => {
    const r = await processed(await bands(), 'bands.png');
    expect(r.dominantColors.map((c) => c.hex)).toHaveLength(3);
  });
});

describe('처리 흐름', () => {
  it('이미 올린 사진이면 무거운 처리 없이 바로 끝낸다', async () => {
    const jpg = await jpegWithOrientation(1);
    const isDuplicate = vi.fn(async (fp: string) => fp === fingerprint(jpg));
    const r = await processPhoto(jpg, 'dup.jpg', { ...baseOpts(), isDuplicate });
    expect(r).toEqual({ status: 'duplicate', fingerprint: fingerprint(jpg) });
    expect(isDuplicate).toHaveBeenCalledOnce();
  });

  it('지원하지 않는 파일은 이유와 함께 거절한다', async () => {
    const err = await processPhoto(Buffer.from('<?xml?><plist/>'), 'IMG_0001.AAE', baseOpts()).catch((e) => e);
    expect(err).toBeInstanceOf(UnsupportedFileError);
    expect(err.message).toContain('편집 기록');
    expect(err.detection.category).toBe('sidecar');
  });

  it('단계별 소요 시간을 남긴다', async () => {
    const r = await processed(await jpegWithOrientation(6), 'time.jpg');
    expect(r.timings.total).toBeGreaterThanOrEqual(0);
    expect(Object.keys(r.timings)).toEqual(['metadata', 'decode', 'render', 'colors', 'total']);
  });
});

describe('사진 정보 해석 세부', () => {
  it('날짜 형식', () => {
    expect(parseExifDate('2026:03:14 10:21:05')).toBe('2026-03-14T10:21:05');
    expect(parseExifDate('2026-03-14 10:21')).toBe('2026-03-14T10:21:00');
    expect(parseExifDate('0000:00:00 00:00:00')).toBeNull();
    expect(parseExifDate('2026:13:01 10:00:00')).toBeNull();
    expect(parseExifDate(undefined)).toBeNull();
  });

  it('위치: 남반구·서경·고도 해석, 0,0 은 위치 없음', () => {
    expect(parseGps({ GPSLatitude: [33, 52, 4], GPSLatitudeRef: 'S', GPSLongitude: [151, 12, 26], GPSLongitudeRef: 'E' })).toMatchObject({
      lat: expect.closeTo(-33.8678, 3),
      lng: expect.closeTo(151.2072, 3),
      alt: null,
    });
    expect(parseGps({ GPSLatitude: 40.7, GPSLongitude: 74, GPSLongitudeRef: 'W', GPSAltitude: 12.34 })).toEqual({
      lat: 40.7,
      lng: -74,
      alt: 12.3,
    });
    expect(parseGps({ GPSLatitude: [0, 0, 0], GPSLongitude: [0, 0, 0] })).toBeNull();
    expect(parseGps({})).toBeNull();
  });

  it('위치가 없는 이유를 가려낸다 (진단)', () => {
    const d = (raw: Record<string, unknown>) => diagnoseGps(raw, parseGps(raw)).note;
    expect(d({ Make: 'RICOH', Model: 'GR III' })).toBe('no_gps_tags');
    expect(d({ Make: 'Canon', GPSVersionID: '2.2.0.0' })).toBe('gps_no_fix');
    expect(d({ GPSLatitude: [0, 0, 0], GPSLongitude: [0, 0, 0], GPSLatitudeRef: 'N', GPSLongitudeRef: 'E' })).toBe('zero');
    expect(d({ GPSLatitude: 'abc', GPSLongitude: 'def' })).toBe('invalid');
    const ok = diagnoseGps({ GPSLatitude: [37, 34, 46.56], GPSLatitudeRef: 'N', GPSLongitude: [126, 58, 37.2], GPSLongitudeRef: 'E' }, parseGps({ GPSLatitude: [37, 34, 46.56], GPSLatitudeRef: 'N', GPSLongitude: [126, 58, 37.2], GPSLongitudeRef: 'E' }));
    expect(ok.note).toBe('ok');
    expect(ok.raw).toContain('GPSLatitudeRef=N');
    expect(summarizeGpsNotes(['no_exif', 'no_exif', 'no_gps_tags', undefined])).toBe('카메라 정보 없음 2장 · 위치 항목 없음 1장 · 이유 모름(예전에 올린 사진) 1장');
  });

  it('카메라 정보가 아예 없는 사진은 no_exif', async () => {
    const plain = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#000' } }).jpeg().toBuffer();
    expect((await readPhotoMetadata(plain, 'jpeg')).gpsNote).toBe('no_exif');
  });

  it('위치: 카메라마다 다른 적는 방식도 읽는다', () => {
    const near = (lat: number, lng: number) => ({ lat: expect.closeTo(lat, 4), lng: expect.closeTo(lng, 4) });
    // XMP 방식 "도,분.소수 반구"
    expect(parseGps({ GPSLatitude: '37,34.776N', GPSLongitude: '126,58.62E' })).toMatchObject(near(37.5796, 126.977));
    // 글자 DMS (°, deg, 따옴표) + 반구가 글자 안에만
    expect(parseGps({ GPSLatitude: `37°34'46.56"N`, GPSLongitude: `126 deg 58' 37.20" E` })).toMatchObject(near(37.5796, 126.977));
    // 분수 글자, 반구 표시가 배열·글자 코드
    expect(parseGps({ GPSLatitude: '33/1 52/1 4/1', GPSLatitudeRef: ['S'], GPSLongitude: '151/1 12/1 26/1', GPSLongitudeRef: 69 })).toMatchObject(near(-33.8678, 151.2072));
    // 'South'·'West' 처럼 길게 적어도
    expect(parseGps({ GPSLatitude: [22, 54, 30], GPSLatitudeRef: 'South', GPSLongitude: [43, 11, 47], GPSLongitudeRef: 'West' })).toMatchObject(near(-22.9083, -43.1964));
    // 이미 음수로 적고 반구 표시는 없음
    expect(parseGps({ GPSLatitude: -33.8678, GPSLongitude: 151.2072 })).toMatchObject(near(-33.8678, 151.2072));
    // 초 칸의 분모가 0 (값 없음) → 도·분만으로
    expect(parseGps({ GPSLatitude: ['37/1', '34/1', '0/0'], GPSLatitudeRef: 'N', GPSLongitude: ['126/1', '58/1', '0/0'], GPSLongitudeRef: 'E' })).toMatchObject(near(37.5667, 126.9667));
    // exifr 가 계산해 둔 값만 있을 때
    expect(parseGps({ latitude: 35.1796, longitude: 129.0756 })).toMatchObject(near(35.1796, 129.0756));
    // 깨진 값
    expect(parseGps({ GPSLatitude: 'abc', GPSLongitude: '127' })).toBeNull();
    expect(parseGps({ GPSLatitude: [95, 0, 0], GPSLatitudeRef: 'N', GPSLongitude: [10, 0, 0] })).toBeNull();
  });
});

describe('[맥에서 직접] 내 사진으로 확인 — tests/fixtures/local 에 사진을 넣으면 실행', () => {
  const localDir = path.join(FIXTURES, 'local');
  const files = fs.existsSync(localDir)
    ? fs.readdirSync(localDir).filter((f) => /\.(heic|heif|jpe?g|png|webp)$/i.test(f))
    : [];
  it.skipIf(files.length === 0).each(files.length ? files : ['(없음)'])('%s', async (file) => {
    const bytes = fs.readFileSync(path.join(localDir, file));
    const r = await processed(bytes, file, { heicDecoder: 'auto' });
    expect(Math.max(r.width, r.height)).toBeLessThanOrEqual(2560);
    expect(r.dominantColors.length).toBeGreaterThan(0);
    if (r.metadata.originalWidth && r.metadata.originalHeight) {
      // 가로·세로 방향이 원본(바로 세운 기준)과 같아야 한다
      expect(r.width >= r.height).toBe(r.metadata.originalWidth >= r.metadata.originalHeight);
    }
  });
});
