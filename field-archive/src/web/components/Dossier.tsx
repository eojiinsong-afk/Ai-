import { GPS_NOTE_TEXT, type GpsNote } from '../../server/images/gps-note';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { api, type Domain, fileUrl, type Photo, type PhotoDetail } from '../lib/api';
import { extOf, failureInfo } from '../lib/format';
import { toDms } from '../lib/geo';
import { putPhoto } from '../lib/live';
import { domainWord, pad, stamp, trackStatus } from '../lib/records';
import { bookHref } from '../lib/router';
import { showError, useUi } from '../lib/store';
import { useTray } from '../lib/tray-store';
import type { AnnotateContext } from '../lib/annotate';
import { Marked, useMarkContext } from './Marked';

const SHOT_TYPES = ['작품', '작품캡션', '전시서문·월텍스트', '기타 기록', '전시공간'];

/**
 * 오른쪽 고정 FIELD DOSSIER (시안 그대로) — 고른 사진 크게 보기 + 조사서 표 + 태그 바로 고치기.
 * 시안에 없던 실제 기능(제목·설명·사진 속 글자 고치기, 작품-캡션 짝, 다시 분석, 지우기)은 같은 결로 아래에 이어 붙였다.
 */
export function Dossier({ photoId, index, recordNo, hideVisual = false }: { photoId: string | null; index: number; recordNo: string | null; hideVisual?: boolean }) {
  const { data } = useQuery({ queryKey: ['photo', photoId], queryFn: () => api.photo(photoId!), enabled: !!photoId });
  if (!photoId || !data)
    return (
      <aside className="dossier" aria-label="Selected photograph dossier">
        <div className="dossier-head">
          <div>
            <div className="title">
              FIELD DOSSIER <span className="signal">/</span> <span className="id">SCN-···</span>
            </div>
            <div className="dossier-state">○ {photoId ? 'LOADING' : 'NO PHOTO SELECTED'}</div>
          </div>
          <span className="eyebrow">PROJECT / {recordNo ?? '···'}</span>
        </div>
        {!hideVisual && (
          <div className="dossier-visual empty">
            <div className="viewfinder" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
            </div>
            <div className="dossier-cross" aria-hidden="true">
              <b />
            </div>
          </div>
        )}
        <div className="dossier-foot">
          <span>AI VISION / LOCAL</span>
          <span>SELECT A PHOTO</span>
        </div>
      </aside>
    );
  return <DossierBody key={photoId} data={data} index={index} recordNo={recordNo} hideVisual={hideVisual} />;
}

function DossierBody({ data, index, recordNo, hideVisual }: { data: PhotoDetail; index: number; recordNo: string | null; hideVisual: boolean }) {
  const qc = useQueryClient();
  const { photo, book } = data;
  const id = photo.id;
  const domain: Domain = photo.domain ?? book?.category ?? '건축';
  const { data: vocab } = useQuery({ queryKey: ['vocab'], queryFn: api.vocab, staleTime: 60_000 });
  const markCtx = useMarkContext(book);
  const { data: state } = useQuery({ queryKey: ['state'], queryFn: api.state, refetchInterval: 15_000 });
  const fresh = useUi((s) => id in s.justDone);

  const apply = (p: Photo) => {
    putPhoto(qc, p);
    void qc.invalidateQueries({ queryKey: ['photo', id] });
  };
  const act = async (fn: () => Promise<{ photo: Photo }>) => {
    try {
      apply((await fn()).photo);
    } catch (err) {
      showError(err);
    }
  };

  const reanalyze = async () => {
    if (photo.edited) {
      const ans = await useUi.getState().ask({
        title: '손으로 고친 사진입니다. 다시 분석할까요?',
        body: '다시 분석하면 직접 고친 제목·태그·설명이 AI 결과로 바뀝니다.',
        actions: [
          { label: '취소', value: 'no', kind: 'ghost' },
          { label: '다시 분석', value: 'yes', kind: 'danger' },
        ],
      });
      if (ans !== 'yes') return;
    }
    try {
      const r = await api.reanalyzePhoto(id);
      apply(r.photo);
      useUi.getState().toast(r.queued ? '다시 분석할 차례에 넣었습니다' : '이미 분석 대기 중입니다');
    } catch (err) {
      showError(err);
    }
  };

  const remove = async () => {
    const ans = await useUi.getState().ask({
      title: '이 사진을 지울까요?',
      body: `${photo.filename} — 아카이브에서만 지워지고, 맥의 원래 사진 파일은 그대로 남습니다.`,
      actions: [
        { label: '취소', value: 'no', kind: 'ghost' },
        { label: '지우기', value: 'yes', kind: 'danger' },
      ],
    });
    if (ans !== 'yes') return;
    try {
      await api.deletePhoto(id);
      useUi.getState().openPhoto(null);
      void qc.invalidateQueries({ queryKey: ['book', photo.bookId] });
      void qc.invalidateQueries({ queryKey: ['search'] });
    } catch (err) {
      showError(err);
    }
  };

  const promote = async (word: string) => {
    try {
      const r = await api.addWord(word, domain);
      useUi.getState().toast(
        r.result.status === 'added' ? `‘${word}’ 단어를 ${domain} 단어장에 넣었습니다 (사진 ${r.promoted}장 표준 태그로)` : `이미 단어장에 있는 단어입니다 (표준 태그: ‘${r.result.tag}’)`,
      );
      void qc.invalidateQueries();
    } catch (err) {
      showError(err);
    }
  };

  const st = photo.analysisStatus;
  const fail = st === 'failed' ? failureInfo(photo) : null;
  const m = photo.metadata;
  const gps = m.gps ?? null;
  const note = (m as { gpsNote?: GpsNote }).gpsNote;
  const cam = [m.make, m.model && m.make && m.model.startsWith(m.make) ? m.model.slice(m.make.length).trim() : m.model].filter(Boolean).join(' ');

  // 조사서 표: 시안의 DATE · LOCATION · CAMERA · DOMAIN 에 AI 가 고른 공간 유형/매체를 더한다
  const group = (d: Domain, g: string) => new Set(vocab?.domains[d]?.[g] ?? []);
  const program = photo.tags.filter((t) => group('건축', '공간·유형').has(t));
  const shot = photo.tags.filter((t) => SHOT_TYPES.includes(t));
  const medium = photo.tags.filter((t) => group('전시', '작품·전시 매체').has(t));
  const rows: Array<[string, React.ReactNode]> = [
    ['DATE', stamp(photo.capturedAt) || 'NOT RECORDED'],
    [
      'LOCATION',
      gps ? (
        `${gps.lat.toFixed(5)}, ${gps.lng.toFixed(5)}${gps.alt !== null ? ` / ${gps.alt}M` : ''}`
      ) : (
        <span title={note && note !== 'ok' ? GPS_NOTE_TEXT[note].long : '예전에 올린 사진이라 이유를 모릅니다. 원본을 다시 끌어다 놓으면 확인합니다.'}>
          NOT RECORDED · {note && note !== 'ok' ? GPS_NOTE_TEXT[note].short : '이유 모름'}
        </span>
      ),
    ],
    ['CAMERA', [cam, m.lensModel].filter(Boolean).join(' / ') || 'NOT RECORDED'],
    ['DOMAIN', domainWord(domain)],
  ];
  if (domain === '건축' && program.length) rows.push(['PROGRAM', program.join(' / ')]);
  if (domain === '전시' && shot.length) rows.push(['SHOT TYPE', shot.join(' / ')]);
  if (domain === '전시' && medium.length) rows.push(['MEDIUM', medium.join(' / ')]);
  rows.push([
    'PROJECT',
    book ? (
      <a href={bookHref(book.id)}>
        {recordNo ? `${recordNo} / ` : ''}
        {book.title} {book.visitYm ?? ''}
      </a>
    ) : (
      '—'
    ),
  ]);
  rows.push(['FILE', `${photo.filename} / ${m.originalWidth ?? photo.width}×${m.originalHeight ?? photo.height}`]);

  const allTags = [...photo.tags.map((t) => ({ t, extra: false })), ...photo.extraTags.map((t) => ({ t, extra: true }))];

  return (
    <aside className="dossier" aria-label="Selected photograph dossier">
      <div className="dossier-head">
        <div>
          <div className="title">
            도판 카드 <span className="signal">/</span> <span className="id">도판 {pad(index, 2)}</span>
          </div>
          <div className={`dossier-state ${st}`}>
            {st === 'processing'
              ? '◉ OBJECT ANALYSIS IN PROGRESS'
              : st === 'pending'
                ? '○ QUEUED FOR ANALYSIS'
                : st === 'failed'
                  ? `■ ANALYSIS FAILED / ${fail?.label ?? ''}`
                  : photo.edited
                    ? '● ANALYSIS COMPLETE / EDITED'
                    : '● ANALYSIS COMPLETE'}
          </div>
        </div>
        <span className="eyebrow">{book?.callNumber ?? `문헌철 / ${recordNo ?? '···'}`}</span>
      </div>

      {!hideVisual && (
      <div className={`dossier-visual reader-screen${st === 'processing' ? ' scanning' : ''}`}>
          <img src={fileUrl(photo.objectKey, photo.updatedAt)} alt={photo.title || photo.filename} />
          <div className="viewfinder" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </div>
          <div className="dossier-cross" aria-hidden="true">
            <b />
          </div>
          {st === 'processing' && <span className="scan-overlay" />}
          <span className="dossier-image-label">
            FRAME {pad(index)} / {extOf(photo.filename) || 'RAW'}
          </span>
          <span className="dossier-coord">{gps ? toDms(gps) : '— / COORDINATE NOT SET'}</span>
        </div>
      )}

      <TiltControl photo={photo} />

      {fail && (
        <div className="dossier-alert">
          <b>ANALYSIS FAILED / {fail.label}</b>
          <span>{photo.analysisError}</span>
          <span className="hint">{fail.hint}</span>
        </div>
      )}

      <div className="dossier-title">
        <TextField
          key={`t${photo.updatedAt}`}
          value={photo.title}
          placeholder={st === 'done' ? 'UNTITLED — 눌러서 제목 쓰기' : 'AI 가 제목을 붙이는 중…'}
          className="dossier-title-input"
          ariaLabel="사진 제목"
          onSave={(title) => act(() => api.updatePhoto(id, { title }))}
        />
      </div>

      {!hideVisual && book?.dossier?.abstract.length ? (
        <section className="reader-abstract" aria-label="3줄 초록">
          <span className="reader-kicker">
            {book.callNumber ?? '540.미분류'} · 3줄 초록
          </span>
          <ol>
            {book.dossier.abstract.slice(0, 3).map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ol>
        </section>
      ) : null}

      <PlateSection photo={photo} book={book} index={index} onChange={apply} />

      <div className="dossier-meta">
        {rows.map(([k, v]) => (
          <div className="meta-row" key={k}>
            <span className="meta-key">{k}</span>
            <span className="meta-value">{v}</span>
          </div>
        ))}
      </div>

      <div className="dossier-tags">
        <div className="tag-heading">
          <span>DETECTED TAGS</span>
          <span>{pad(allTags.length, 2)} LABELS</span>
        </div>
        <div className={`tag-list${fresh ? ' fill' : ''}`}>
          {allTags.map(({ t, extra }) => (
            <span key={(extra ? 'x:' : 's:') + t} className={`tag-chip${extra ? ' extra' : ''}`} title={extra ? '단어장에 없는 보조 태그' : undefined}>
              {t}
              {extra && (
                <button type="button" className="promote" title="단어장에 넣기 (표준 태그로)" aria-label={`${t} 단어장에 넣기`} onClick={() => void promote(t)}>
                  +
                </button>
              )}
              <button type="button" aria-label={`Remove ${t} tag`} title={`'${t}' 빼기`} onClick={() => void act(() => api.removeTag(id, t))}>
                ×
              </button>
            </span>
          ))}
          {allTags.length === 0 && <span className="tag-empty">{st === 'done' ? 'NO LABELS' : 'WAITING FOR AI…'}</span>}
        </div>
        <TagInput domain={domain} existing={allTags.map((x) => x.t)} onAdd={(w) => act(() => api.addTag(id, w))} />
        {photo.extraTags.length > 0 && <div className="tag-hint">점선 = 단어장에 없는 태그 · + 로 단어장에 넣기</div>}
      </div>

      <div className="dossier-notes">
        <NoteField label="DESCRIPTION" ctx={markCtx} value={photo.description} stamp={photo.updatedAt} onSave={(description) => act(() => api.updatePhoto(id, { description }))} />
        <CaptionSection data={data} onChange={apply} />
        <NoteField label="OCR TEXT" value={photo.ocrText} stamp={photo.updatedAt} onSave={(ocrText) => act(() => api.updatePhoto(id, { ocrText }))} />
      </div>

      <div className="dossier-foot">
        <span>ENGINE / {state?.ai.model ?? 'GEMINI'}</span>
        <span className="foot-actions">
          <span>{trackStatus(photo)}</span>
          <TrayButton photo={photo} />
          <button type="button" onClick={() => void reanalyze()} disabled={st === 'pending' || st === 'processing'}>
            ↻ RE-ANALYZE
          </button>
          <button type="button" className="danger" onClick={() => void remove()}>
            × DELETE
          </button>
        </span>
      </div>
    </aside>
  );
}

function NoteField({ label, value, stamp: s, onSave, ctx }: { label: string; value: string; stamp: string; onSave: (v: string) => Promise<void>; ctx?: AnnotateContext }) {
  const [editing, setEditing] = useState(false);
  // 칠한 글(YAMP)로 보여 주다가 누르면 고치는 칸으로
  const marked = ctx && value.trim() && !editing;
  return (
    <div className="note">
      <div className="tag-heading">
        <span>{label}</span>
        <span>{marked ? 'CLICK TO EDIT' : '⌘↵ SAVE'}</span>
      </div>
      {marked ? (
        <button type="button" className="marked-view" onClick={() => setEditing(true)} title="눌러서 고치기">
          <Marked text={value} ctx={ctx} />
        </button>
      ) : (
        <TextField key={`${label}${s}`} multiline autoFocus={editing} value={value} placeholder="—" ariaLabel={label} onSave={onSave} onDone={() => setEditing(false)} />
      )}
    </div>
  );
}

/** 누르면 고칠 수 있는 글 칸. 칸을 벗어나거나 Enter(제목) / ⌘Enter(긴 글) 로 저장, Esc 는 되돌리기 */
function TextField(props: { value: string; placeholder: string; multiline?: boolean; autoFocus?: boolean; className?: string; ariaLabel: string; onSave: (v: string) => Promise<void> | void; onDone?: () => void }) {
  const [v, setV] = useState(props.value);
  const save = () => {
    if (v.trim() !== props.value.trim()) void props.onSave(v);
    props.onDone?.();
  };
  const common = {
    className: `note-field ${props.className ?? ''}`,
    value: v,
    placeholder: props.placeholder,
    onBlur: save,
    autoFocus: props.autoFocus,
    'aria-label': props.ariaLabel,
  };
  if (props.multiline)
    return (
      <textarea
        {...common}
        rows={Math.min(8, Math.max(2, v.split('\n').length + 1))}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) (e.target as HTMLTextAreaElement).blur();
          if (e.key === 'Escape') setV(props.value);
        }}
      />
    );
  return (
    <input
      {...common}
      onChange={(e) => setV(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') setV(props.value);
      }}
    />
  );
}

/** + ADD TAG: 단어장(동의어 포함)에서 자동 완성, ↑↓ 로 고르고 Enter */
function TagInput({ domain, existing, onAdd }: { domain: Domain; existing: string[]; onAdd: (w: string) => Promise<void> }) {
  const { data } = useQuery({ queryKey: ['vocab'], queryFn: api.vocab, staleTime: 60_000 });
  const [text, setText] = useState('');
  const [sel, setSel] = useState(0);
  const words = useMemo(() => {
    if (!data) return [] as Array<{ tag: string; via?: string; domain: Domain }>;
    const out: Array<{ tag: string; via?: string; domain: Domain }> = [];
    for (const d of [domain, domain === '건축' ? '전시' : '건축'] as Domain[])
      for (const list of Object.values(data.domains[d])) for (const tag of list) out.push({ tag, domain: d });
    for (const [tag, syns] of Object.entries(data.synonyms)) for (const s of syns) out.push({ tag, via: s, domain });
    return out;
  }, [data, domain]);
  const key = text.trim().replace(/\s/g, '');
  const matches = key
    ? words
        .filter((w) => (w.via ?? w.tag).replace(/\s|·/g, '').includes(key) && !existing.includes(w.tag))
        .filter((w, i, arr) => arr.findIndex((x) => x.tag === w.tag) === i)
        .slice(0, 8)
    : [];
  const add = async (w: string) => {
    if (!w.trim()) return;
    await onAdd(w);
    setText('');
    setSel(0);
  };
  return (
    <form
      className="add-tag-row"
      onSubmit={(e) => {
        e.preventDefault();
        void add(matches[sel]?.tag ?? text);
      }}
    >
      <input
        className="add-tag-input"
        type="text"
        placeholder="TYPE A NEW TAG..."
        maxLength={24}
        value={text}
        aria-label="New tag"
        onChange={(e) => {
          setText(e.target.value);
          setSel(0);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setSel((s) => Math.min(s + 1, matches.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setSel((s) => Math.max(s - 1, 0));
          } else if (e.key === 'Escape') setText('');
        }}
      />
      <button className="add-tag-btn" type="submit">
        ＋ ADD TAG
      </button>
      {matches.length > 0 && (
        <div className="suggest">
          {matches.map((m, i) => (
            <button key={m.tag} type="button" className={i === sel ? 'on' : ''} onMouseDown={(e) => e.preventDefault()} onClick={() => void add(m.tag)}>
              <span>{m.tag}</span>
              <small>{m.via ? `‘${m.via}’ → 표준 태그` : m.domain === '건축' ? 'ARCH' : 'EXH'}</small>
            </button>
          ))}
        </div>
      )}
    </form>
  );
}

/** 작품-캡션 짝 */
function CaptionSection({ data, onChange }: { data: PhotoDetail; onChange: (p: Photo) => void }) {
  const { photo, caption, artworks } = data;
  const isCaption = photo.tags.includes('작품캡션');
  if (!caption && !isCaption && !photo.pairingManual) return null;
  const run = async (fn: () => Promise<{ photo: Photo }>) => {
    try {
      onChange((await fn()).photo);
    } catch (err) {
      showError(err);
    }
  };
  const open = useUi.getState().openPhoto;
  return (
    <div className="note">
      <div className="tag-heading">
        <span>⛓ CAPTION PAIR</span>
        <span>{photo.pairingManual ? 'MANUAL' : 'AUTO'}</span>
      </div>
      {caption && (
        <div className="pair-box">
          <img src={fileUrl(caption.photo.thumbKey)} alt="" />
          <div>
            <strong>{caption.summary || '(캡션 글 없음)'}</strong>
            <small>CAPTION / {caption.photo.filename}</small>
          </div>
          <button type="button" className="action-btn" onClick={() => open(caption.photo.id)}>
            VIEW
          </button>
        </div>
      )}
      {isCaption && artworks.length > 0 && (
        <div className="pair-artworks">
          <small>ARTWORKS / {pad(artworks.length, 2)}</small>
          {artworks.map((a) => (
            <button key={a.id} type="button" className="filter-tab" onClick={() => open(a.id)}>
              {a.title || a.filename}
            </button>
          ))}
        </div>
      )}
      {!isCaption && (caption || photo.pairingManual) && (
        <div className="pair-actions">
          {caption && (
            <button type="button" className="action-btn" onClick={() => void run(() => api.setCaption(photo.id, null))}>
              UNPAIR
            </button>
          )}
          {photo.pairingManual && (
            <button type="button" className="action-btn" onClick={() => void run(() => api.autoCaption(photo.id))}>
              AUTO PAIR
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** 조사서 아래: 이 사진을 공유 트레이에 담기 / 빼기 */
function TrayButton({ photo }: { photo: Photo }) {
  const inTray = useTray((s) => s.entries.some((e) => e.id === photo.id));
  return (
    <button type="button" className={inTray ? 'on' : ''} onClick={() => useTray.getState().toggle(photo)}>
      {inTray ? '✓ 출력 담김' : '+ 출력 담기'}
    </button>
  );
}

/**
 * 도판 캡션 + 채집 디테일 칩. 메모에서 나온 디테일(문헌철의 채집 디테일 목록) 중 아직 안 붙은 것은 점선 칩 — 한 번 누르면 붙는다.
 * 손으로 고치면 '교정' 으로 남아 다음 통합 분석 때 AI 에게 예시로 보여 준다.
 */
function PlateSection({ photo, book, index, onChange }: { photo: Photo; book: PhotoDetail['book']; index: number; onChange: (p: Photo) => void }) {
  const [word, setWord] = useState('');
  const save = async (patch: { caption?: string; details?: string[] }) => {
    try {
      onChange((await api.editPlate(photo.id, patch)).photo);
    } catch (err) {
      showError(err);
    }
  };
  const tags = photo.detailTags ?? [];
  const qc = useQueryClient();
  const { data: training } = useQuery({ queryKey: ['training'], queryFn: api.training, staleTime: 30_000 });
  const pinned = training?.fewshot.some((f) => f.photoId === photo.id) ?? false;
  const [pinning, setPinning] = useState(false);
  const pin = async () => {
    if (!pinned && !photo.plateCaption.trim() && !tags.length) return useUi.getState().toast('캡션·칩을 먼저 고쳐 주세요', 'error');
    setPinning(true);
    try {
      await api.setFewshot(photo.id, !pinned);
      void qc.invalidateQueries({ queryKey: ['training'] });
      useUi.getState().toast(pinned ? '퓨샷 예시에서 뺐습니다' : '퓨샷 예시로 고정 — 다음 Gemini 분석부터 이 도판(사진+캡션+키워드)을 본보기로 함께 보냅니다');
    } catch (err) {
      showError(err);
    } finally {
      setPinning(false);
    }
  };
  const suggestions = (book?.dossier?.details ?? []).filter((t) => !tags.includes(t));
  const add = (t: string) => {
    const w = t.trim();
    if (w && !tags.includes(w)) void save({ details: [...tags, w] });
  };
  return (
    <div className="plate-section">
      <div className="tag-heading">
        <span>도판 {pad(index, 2)} · 캡션</span>
        <span>{photo.plateEdited ? '교정됨' : photo.plateCaption ? 'AI 매칭' : '—'}</span>
      </div>
      <button type="button" className={`fewshot-btn${pinned ? ' on' : ''}`} aria-pressed={pinned} onClick={() => void pin()} disabled={pinning} title="손으로 고친 캡션·키워드를 AI 훈련의 퓨샷 예시로 고정 — 모든 Gemini 요청에 함께 들어갑니다">
        {pinned ? '■ 퓨샷 예시 고정됨' : '□ 퓨샷 예시로 고정'}
      </button>
      <TextField
        key={`c${photo.updatedAt}`}
        value={photo.plateCaption}
        placeholder="도판 캡션"
        className="plate-caption-input"
        ariaLabel="도판 캡션"
        onSave={(caption) => save({ caption })}
      />
      <div className="plate-chips" aria-label="채집 디테일">
        {tags.map((t) => (
          <span key={t} className="tag-chip detail">
            {t}
            <button type="button" aria-label={`${t} 떼기`} title={`'${t}' 떼기`} onClick={() => void save({ details: tags.filter((x) => x !== t) })}>
              ×
            </button>
          </span>
        ))}
        {suggestions.map((t) => (
          <button key={`s:${t}`} type="button" className="tag-chip plate-suggest" title="이 도판에 붙이기" onClick={() => add(t)}>
            + {t}
          </button>
        ))}
        <input
          className="add-tag-input plate-chip-input"
          value={word}
          placeholder="+ 디테일"
          aria-label="채집 디테일 더하기"
          onChange={(e) => setWord(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              add(word);
              setWord('');
            }
          }}
        />
      </div>
    </div>
  );
}

/** 18단계 [각도 미세조정 / 원본 복원] — 자동으로 바로 세운 사진을 눈으로 보며 ±8° 안에서 고치거나 돌리기 전으로 */
function TiltControl({ photo }: { photo: Photo }) {
  const qc = useQueryClient();
  const [val, setVal] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const shown = val ?? photo.straightenDeg;
  const send = async (body: { deg?: number; auto?: boolean; restore?: boolean }) => {
    setBusy(true);
    try {
      const r = await api.straighten(photo.id, body);
      putPhoto(qc, r.photo);
    } catch (err) {
      showError(err);
    } finally {
      setVal(null);
      setBusy(false);
    }
  };
  const fmt = (d: number) => `${d > 0 ? '+' : ''}${d.toFixed(1)}°`;
  return (
    <div className="tilt-ctl" aria-label="각도 미세조정">
      <span className="tilt-label">각도 미세조정</span>
      <button type="button" className="col-tool" disabled={busy} onClick={() => void send({ deg: Math.max(-8, Math.round((photo.straightenDeg - 0.1) * 10) / 10) })} aria-label="0.1도 왼쪽으로">
        −
      </button>
      <input
        type="range"
        min={-8}
        max={8}
        step={0.1}
        value={shown}
        disabled={busy}
        onChange={(e) => setVal(Number(e.target.value))}
        onPointerUp={() => val !== null && void send({ deg: val })}
        onKeyUp={() => val !== null && void send({ deg: val })}
        aria-label="수직·수평 각도"
      />
      <button type="button" className="col-tool" disabled={busy} onClick={() => void send({ deg: Math.min(8, Math.round((photo.straightenDeg + 0.1) * 10) / 10) })} aria-label="0.1도 오른쪽으로">
        +
      </button>
      <b className="tilt-val">{fmt(shown)}</b>
      <button type="button" className="col-tool" disabled={busy || photo.autoDeg === 0 || photo.straightenDeg === photo.autoDeg} onClick={() => void send({ auto: true })} title={photo.autoDeg ? `자동으로 찾은 각도 ${fmt(photo.autoDeg)}` : '자동으로 고칠 기울기를 못 찾았습니다'}>
        자동
      </button>
      <button type="button" className="col-tool" disabled={busy || photo.straightenDeg === 0} onClick={() => void send({ restore: true })}>
        원본 복원
      </button>
    </div>
  );
}
