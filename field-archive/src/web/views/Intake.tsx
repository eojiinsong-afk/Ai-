import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { GeoInput } from '../components/GeoInput';
import { type Recording, Recorder } from '../components/Recorder';
import { api } from '../lib/api';
import { analyzeAfterUploads, groupsFromPicked } from '../lib/drop-actions';
import { useIntake } from '../lib/intake-store';
import { go } from '../lib/router';
import { showError, useUi } from '../lib/store';
import { enqueueUploads } from '../lib/uploads';
import type { LatLng } from '../../server/geo/places';

/** 함께 고른 글 메모(.txt · .md)를 접수 메모 뒤에 붙인다 */
export async function appendMemoFiles(side: readonly File[]) {
  const texts = await Promise.all(side.map((f) => f.text()));
  useIntake.getState().setMemo((m) => [m, ...texts].filter((x) => x.trim()).join('\n\n'));
}

const two = (n: number) => String(n).padStart(2, '0');
const defaultTitle = (d = new Date()) => `접수 ${d.getFullYear()}.${two(d.getMonth() + 1)}.${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;

/**
 * 13단계 3열 · 추가 / Intake — 사진 끌어 놓기 · 파일/폴더 고르기 + 맥북 마이크 녹음 + 글 메모 + 좌표(선택).
 * [접수 · 분석 시작] 을 누르면 문헌철을 만들고 → 사진 올리기 → 녹음·메모·좌표 저장 → 올리기가 끝나면 통합 분석.
 */
export function IntakeView() {
  const qc = useQueryClient();
  const { files, skipped, add, remove, clear, memo, setMemo } = useIntake();
  const [title, setTitle] = useState('');
  const [rec, setRec] = useState<Recording | null>(null);
  const [geo, setGeo] = useState<LatLng | null>(null);
  const [busy, setBusy] = useState(false);
  // 접수가 끝나면 녹음기를 새것으로 (지난 녹음이 남지 않게)
  const [round, setRound] = useState(0);
  const [over, setOver] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);

  const picked = (list: FileList | null) => {
    if (!list?.length) return;
    const groups = groupsFromPicked(list);
    const n = add(groups.flatMap((g) => g.files));
    const folder = groups.find((g) => g.folderName)?.folderName;
    if (folder && !title) setTitle(folder);
    const side = groups.flatMap((g) => g.side ?? []);
    if (side.length) void appendMemoFiles(side);
    if (!n) useUi.getState().toast('사진 없음', 'error');
  };

  const empty = files.length === 0 && !rec && !memo.trim();
  const submit = async () => {
    if (empty) return useUi.getState().toast('비어 있음', 'error');
    setBusy(true);
    try {
      const { book } = await api.createBook({ title: title.trim() || defaultTitle() });
      if (files.length) enqueueUploads(book.id, files.map((f) => f.file));
      if (rec) await api.uploadRecording(book.id, rec.blob, rec.mime);
      if (memo.trim()) await api.setMemo(book.id, memo.trim());
      if (geo) await api.setGeo(book.id, { lat: geo.lat, lng: geo.lng });
      analyzeAfterUploads(book.id);
      useUi.getState().toast(`접수 · ${files.length}장${rec ? ' · 녹음' : ''}${memo.trim() ? ' · 메모' : ''}${geo ? ' · 좌표' : ''}`);
      void qc.invalidateQueries({ queryKey: ['books'] });
      void qc.invalidateQueries({ queryKey: ['places'] });
      // 미리보기 주소는 올리기 카드가 따로 만든다 — 여기 것은 비운다
      clear();
      setTitle('');
      setMemo('');
      setRec(null);
      setGeo(null);
      setRound((n) => n + 1);
      go({ name: 'book', id: book.id });
    } catch (err) {
      showError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="intake-screen">
      <header className="col-head">
        <span className="col-no">03</span>
        <h2>
          추가 <small>/ Intake</small>
        </h2>
      </header>

      <div className="intake-grid">
        <div
          className={`intake-drop${over ? ' over' : ''}${files.length ? ' has' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={() => setOver(false)}
        >
          {files.length === 0 ? (
            <div className="intake-empty">
              <strong>사진 놓기</strong>
            </div>
          ) : (
            <ol className="intake-thumbs">
              {files.map((f, i) => (
                <li key={f.id}>
                  {f.url ? <img src={f.url} alt="" /> : <span className="raw">{f.file.name.split('.').pop()?.toUpperCase()}</span>}
                  <em>A{i + 1}</em>
                  <button type="button" onClick={() => remove(f.id)} aria-label={`${f.file.name} 빼기`}>
                    ×
                  </button>
                </li>
              ))}
            </ol>
          )}
          <div className="intake-pick">
            <button type="button" className="text-btn solid" onClick={() => fileInput.current?.click()}>
              파일 선택
            </button>
            <button type="button" className="text-btn" onClick={() => folderInput.current?.click()}>
              폴더 선택
            </button>
            <AirdropSwitch />
            {files.length > 0 && (
              <>
                <span className="count">
                  {files.length}장{skipped ? ` · 사진 아님 ${skipped}개 건너뜀` : ''}
                </span>
                <button type="button" className="text-btn" onClick={clear}>
                  모두 빼기
                </button>
              </>
            )}
          </div>
          <input ref={fileInput} type="file" hidden multiple accept="image/*,.heic,.heif,.dng,.txt,.md" onChange={(e) => {
            picked(e.target.files);
            e.target.value = '';
          }} />
          <input
            ref={folderInput}
            type="file"
            hidden
            multiple
            {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
            onChange={(e) => {
              picked(e.target.files);
              e.target.value = '';
            }}
          />
        </div>

        <div className="intake-form">
          <label className="field">
            <span>제목</span>
            <input type="text" value={title} placeholder={defaultTitle()} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <div className="field">
            <span>녹음</span>
            <Recorder key={round} busy={busy} onRecorded={setRec} onCleared={() => setRec(null)} onTranscript={(t) => setMemo((m) => (m.trim() ? `${m.trim()}\n${t}` : t))} />
          </div>
          <label className="field">
            <span>메모</span>
            <textarea rows={5} value={memo} onChange={(e) => setMemo(e.target.value)} />
          </label>
          <div className="field">
            <span>좌표</span>
            <GeoInput value={geo} live onSave={setGeo} onClear={() => setGeo(null)} />
          </div>
          <button type="button" className="submit-btn" onClick={() => void submit()} disabled={busy || empty}>
            {busy && <span className="spinner" />}추가 · 분석 시작
          </button>
        </div>
      </div>
    </div>
  );
}

/** 15단계: [AirDrop 받기] — 켜 두면 '다운로드' 폴더에 새로 들어온 사진이 바로 이 칸에 들어온다 */
function AirdropSwitch() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['airdrop'], queryFn: api.airdrop, staleTime: 30_000 });
  const [busy, setBusy] = useState(false);
  const on = !!q.data?.on;
  const toggle = async () => {
    setBusy(true);
    try {
      qc.setQueryData(['airdrop'], await api.setAirdrop(!on));
    } catch (err) {
      showError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      type="button"
      className={`text-btn airdrop-btn${on ? ' on' : ''}`}
      aria-pressed={on}
      disabled={busy || q.isPending}
      title={q.data?.dir}
      onClick={() => void toggle()}
    >
      <i className="airdrop-dot" aria-hidden="true" />
      {on ? 'AirDrop 받는 중' : 'AirDrop 받기'}
    </button>
  );
}
