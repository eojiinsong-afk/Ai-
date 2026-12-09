import { beforeEach, describe, expect, it } from 'vitest';
import { fetchDrop, placeDrop } from '../../src/web/lib/airdrop';
import { useIntake } from '../../src/web/lib/intake-store';

describe('15단계: AirDrop 으로 받은 파일 → 3열 접수 칸', () => {
  beforeEach(() => {
    useIntake.getState().clear();
    useIntake.getState().setMemo('');
  });

  it('서버에서 받아 원래 이름의 File 로 만든다', async () => {
    const fake = (async (url: string) => {
      expect(url).toBe('/api/airdrop/files/abc');
      return new Response(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/heic' }));
    }) as unknown as typeof fetch;
    const f = await fetchDrop({ id: 'abc', name: 'IMG_0001.HEIC', kind: 'image' }, fake);
    expect(f.name).toBe('IMG_0001.HEIC');
    expect(f.size).toBe(3);
    const gone = (async () => new Response(JSON.stringify({ error: '받은 파일이 폴더에서 사라졌습니다' }), { status: 404 })) as unknown as typeof fetch;
    await expect(fetchDrop({ id: 'x', name: 'a.jpg', kind: 'image' }, gone)).rejects.toThrow('사라졌습니다');
  });

  it('사진은 도판으로, 글 메모는 메모 뒤에 붙는다 (같은 사진 두 번은 한 번만)', async () => {
    const heic = new File([new Uint8Array([1, 2, 3])], 'IMG_0001.HEIC');
    expect(await placeDrop(heic, 'image')).toBe(1);
    expect(await placeDrop(heic, 'image')).toBe(0);
    expect(useIntake.getState().files.map((f) => f.file.name)).toEqual(['IMG_0001.HEIC']);
    useIntake.getState().setMemo('1층 셔터');
    expect(await placeDrop(new File(['을지로 157 세운상가'], 'memo.txt'), 'text')).toBe(0);
    expect(useIntake.getState().memo).toBe('1층 셔터\n\n을지로 157 세운상가');
  });
});
