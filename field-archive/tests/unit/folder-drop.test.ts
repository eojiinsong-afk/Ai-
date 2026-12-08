/** 2단계: 끌어다 놓은 폴더 읽기 (브라우저 폴더 항목을 흉내 내서) */
import { describe, expect, it } from 'vitest';
import { type EntryLike, groupDropped, isUploadCandidate, walkEntry } from '../../src/web/lib/folder-drop';

type F = { name: string };
const file = (name: string): EntryLike<F> => ({ name, isFile: true, isDirectory: false, file: (ok) => ok({ name }) });
/** 브라우저처럼 readEntries 가 한 번에 batch 개씩만 준다 */
const dir = (name: string, children: EntryLike<F>[], batch = 100): EntryLike<F> => ({
  name,
  isFile: false,
  isDirectory: true,
  createReader: () => {
    let i = 0;
    return {
      readEntries: (ok) => {
        const out = children.slice(i, i + batch);
        i += batch;
        ok(out);
      },
    };
  },
});

describe('폴더 읽기', () => {
  it('하위 폴더까지 모두 읽고, 숨김 파일은 빼고, 영상·보조 파일은 건너뛴 수로 센다', async () => {
    const d = dir('202603_경복궁', [file('IMG_2.HEIC'), file('.DS_Store'), dir('보정본', [file('IMG_10.jpg'), file('IMG_10.AAE')]), file('IMG_1.HEIC'), file('clip.MOV'), dir('.git', [file('x.jpg')])]);
    const r = await walkEntry(d);
    expect(r.files.map((f) => f.name).sort()).toEqual(['IMG_1.HEIC', 'IMG_10.jpg', 'IMG_2.HEIC']);
    expect(r.skipped).toBe(2);
  });

  it('readEntries 를 빈 목록이 올 때까지 반복한다 (100장 넘는 폴더)', async () => {
    const many = Array.from({ length: 250 }, (_, i) => file(`IMG_${i}.JPG`));
    const r = await walkEntry(dir('큰폴더', many, 100));
    expect(r.files).toHaveLength(250);
  });

  it('폴더는 책 하나씩, 폴더 없이 놓은 사진은 한 묶음', async () => {
    const groups = await groupDropped([dir('202603_경복궁', [file('a.jpg')]), file('x.jpg'), dir('202604_김수근 전시', [file('b.jpg')]), file('y.HEIC')]);
    expect(groups.map((g) => [g.folderName, g.files.map((f) => f.name)])).toEqual([
      ['202603_경복궁', ['a.jpg']],
      ['202604_김수근 전시', ['b.jpg']],
      [null, ['x.jpg', 'y.HEIC']],
    ]);
  });

  it('폴더 항목을 못 읽는 브라우저면 파일 목록으로 대신한다', async () => {
    const groups = await groupDropped([], [{ name: 'a.jpg' }, { name: 'b.mov' }, { name: '.DS_Store' }]);
    expect(groups).toEqual([{ folderName: null, files: [{ name: 'a.jpg' }], skipped: 1 }]);
  });

  it('올릴 후보: 사진·RAW·모르는 확장자는 올리고(서버가 판단), 영상·보조 파일은 뺀다', () => {
    for (const n of ['a.HEIC', 'b.jpg', 'c.DNG', 'd.png', 'e.tif']) expect(isUploadCandidate(n), n).toBe(true);
    for (const n of ['a.MOV', 'b.mp4', 'c.AAE', 'd.xmp', '.hidden.jpg']) expect(isUploadCandidate(n), n).toBe(false);
  });
});

describe('9단계: 사진 여러 장 + 음성 메모 / 글 메모 함께 놓기', () => {
  it('폴더 안 음성·글 메모는 side 로 따로 모으고 사진 올리기에서는 뺀다', async () => {
    const g = await groupDropped([dir('2026.12_세운상가', [file('a.jpg'), file('memo.m4a'), file('note.txt'), file('b.HEIC')])]);
    expect(g).toEqual([{ folderName: '2026.12_세운상가', files: [{ name: 'a.jpg' }, { name: 'b.HEIC' }], skipped: 0, side: [{ name: 'memo.m4a' }, { name: 'note.txt' }] }]);
  });
  it('폴더 없이 놓아도 메모만 있으면 묶음이 생긴다', async () => {
    const g = await groupDropped([], [{ name: 'voice.mp3' }]);
    expect(g).toEqual([{ folderName: null, files: [], skipped: 0, side: [{ name: 'voice.mp3' }] }]);
  });
});
