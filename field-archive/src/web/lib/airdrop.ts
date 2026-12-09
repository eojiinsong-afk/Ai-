/**
 * 15단계: [AirDrop 받기] — 서버가 '다운로드' 폴더에서 새 파일을 찾았다고 알리면(airdrop-file)
 * 파일을 받아 3열 접수 칸에 바로 넣는다. 사진은 도판으로, .txt · .md 는 메모 뒤에 붙인다.
 */
import { useIntake } from './intake-store';

export interface DropNotice {
  id: string;
  name: string;
  kind: 'image' | 'text';
}

/** 받은 파일을 File 로 (이름은 서버가 알려 준 그대로) */
export async function fetchDrop(d: DropNotice, f: typeof fetch = fetch): Promise<File> {
  const res = await f(`/api/airdrop/files/${encodeURIComponent(d.id)}`);
  if (!res.ok) {
    const j = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(j.error ?? `받기 실패 (${res.status})`);
  }
  const blob = await res.blob();
  return new File([blob], d.name, { type: blob.type, lastModified: Date.now() });
}

/** 접수 칸에 넣기 — 넣은 장수 (메모면 0) */
export async function placeDrop(file: File, kind: DropNotice['kind']): Promise<number> {
  const intake = useIntake.getState();
  if (kind === 'text') {
    const t = (await file.text()).trim();
    if (t) intake.setMemo((m) => [m, t].filter((x) => x.trim()).join('\n\n'));
    return 0;
  }
  return intake.add([file]);
}
