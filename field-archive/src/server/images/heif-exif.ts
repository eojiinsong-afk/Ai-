/**
 * HEIC 파일 안에서 사진 정보(EXIF) 덩어리를 직접 꺼내는 예비 장치.
 *
 * 사진 정보 읽기 부품(exifr)이 일부 HEIC 파일(저장 위치를 'base_offset'으로 적는 파일)을
 * 읽지 못해서, 그럴 때만 이 장치로 꺼낸 덩어리를 다시 읽힌다.
 *
 * HEIC 구조: [ftyp] [meta: iinf(항목 목록) · iloc(항목 위치)] [mdat: 실제 데이터]
 */

interface Box {
  type: string;
  /** 상자 내용 시작 (머리 다음) */
  start: number;
  end: number;
}

function readBoxes(b: Buffer, start: number, end: number): Box[] {
  const boxes: Box[] = [];
  let p = start;
  while (p + 8 <= end) {
    let size = b.readUInt32BE(p);
    const type = b.toString('latin1', p + 4, p + 8);
    let header = 8;
    if (size === 1) {
      if (p + 16 > end) break;
      size = Number(b.readBigUInt64BE(p + 8));
      header = 16;
    } else if (size === 0) {
      size = end - p;
    }
    if (size < header || p + size > end) break;
    boxes.push({ type, start: p + header, end: p + size });
    p += size;
  }
  return boxes;
}

function readUInt(b: Buffer, p: number, bytes: number): number {
  switch (bytes) {
    case 0:
      return 0;
    case 2:
      return b.readUInt16BE(p);
    case 4:
      return b.readUInt32BE(p);
    case 8:
      return Number(b.readBigUInt64BE(p));
    default:
      throw new Error(`지원하지 않는 크기 ${bytes}`);
  }
}

/** iinf 에서 'Exif' 항목 번호 찾기 */
function findExifItemId(b: Buffer, iinf: Box): number | null {
  const version = b[iinf.start]!;
  const childStart = iinf.start + 4 + (version === 0 ? 2 : 4);
  for (const infe of readBoxes(b, childStart, iinf.end)) {
    if (infe.type !== 'infe') continue;
    const v = b[infe.start]!;
    if (v < 2) continue;
    let p = infe.start + 4;
    const itemId = v === 2 ? b.readUInt16BE(p) : b.readUInt32BE(p);
    p += v === 2 ? 2 : 4;
    p += 2; // protection index
    if (b.toString('latin1', p, p + 4) === 'Exif') return itemId;
  }
  return null;
}

/** iloc 에서 항목 데이터 위치(여러 조각일 수 있음) 찾기 */
function findItemExtents(b: Buffer, iloc: Box, itemId: number): Array<[number, number]> | null {
  const version = b[iloc.start]!;
  let p = iloc.start + 4;
  const sizes1 = b[p++]!;
  const sizes2 = b[p++]!;
  const offsetSize = sizes1 >> 4;
  const lengthSize = sizes1 & 0x0f;
  const baseOffsetSize = sizes2 >> 4;
  const indexSize = version >= 1 ? sizes2 & 0x0f : 0;
  const itemCount = version < 2 ? b.readUInt16BE(p) : b.readUInt32BE(p);
  p += version < 2 ? 2 : 4;

  for (let i = 0; i < itemCount; i++) {
    const id = version < 2 ? b.readUInt16BE(p) : b.readUInt32BE(p);
    p += version < 2 ? 2 : 4;
    let constructionMethod = 0;
    if (version >= 1) {
      constructionMethod = b.readUInt16BE(p) & 0x0f;
      p += 2;
    }
    p += 2; // data reference index
    const baseOffset = readUInt(b, p, baseOffsetSize);
    p += baseOffsetSize;
    const extentCount = b.readUInt16BE(p);
    p += 2;
    const extents: Array<[number, number]> = [];
    for (let e = 0; e < extentCount; e++) {
      p += indexSize;
      const offset = readUInt(b, p, offsetSize);
      p += offsetSize;
      const length = readUInt(b, p, lengthSize);
      p += lengthSize;
      extents.push([baseOffset + offset, length]);
    }
    if (id === itemId) return constructionMethod === 0 ? extents : null;
  }
  return null;
}

/** HEIC 에서 TIFF 형식의 EXIF 덩어리를 꺼낸다. 못 찾으면 null. */
export function extractHeifExif(bytes: Uint8Array): Buffer | null {
  try {
    const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const meta = readBoxes(b, 0, b.length).find((x) => x.type === 'meta');
    if (!meta) return null;
    const children = readBoxes(b, meta.start + 4, meta.end); // meta 는 버전·플래그 4바이트 뒤에 자식 상자
    const iinf = children.find((x) => x.type === 'iinf');
    const iloc = children.find((x) => x.type === 'iloc');
    if (!iinf || !iloc) return null;
    const itemId = findExifItemId(b, iinf);
    if (itemId === null) return null;
    const extents = findItemExtents(b, iloc, itemId);
    if (!extents || extents.length === 0) return null;
    const payload = Buffer.concat(
      extents.map(([off, len]) => {
        if (off + len > b.length) throw new Error('범위 밖');
        return b.subarray(off, off + len);
      }),
    );
    // Exif 항목: [TIFF 머리까지 건너뛸 바이트 수(4바이트)] [보통 "Exif\0\0"] [TIFF]
    const skip = payload.readUInt32BE(0);
    const tiff = payload.subarray(4 + skip);
    const sig = tiff.toString('latin1', 0, 2);
    return sig === 'MM' || sig === 'II' ? tiff : null;
  } catch {
    return null;
  }
}
