import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { api, type Domain, fileUrl, type Photo, type PhotoDetail } from '../lib/api';
import { bookHref } from '../lib/router';
import { failureInfo, shotTime } from '../lib/format';
import { putPhoto } from '../lib/live';
import { showError, useUi } from '../lib/store';
import { IconLink, IconRefresh, IconTrash, IconX } from './Icons';
import { TagChips } from './TagChips';

/** 오른쪽 서랍: 사진 크게 보기 + 제목·태그·설명 바로 고치기 */
export function PhotoPanel() {
  const id = useUi((s) => s.openPhotoId);
  const close = () => useUi.getState().openPhoto(null);
  useEffect(() => {
    if (!id) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !useUi.getState().confirm && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [id]);
  if (!id) return null;
  return (
    <>
      <div className="drawer-backdrop" onClick={close} />
      <aside className="drawer" aria-label="사진 자세히">
        <PanelBody key={id} id={id} onClose={close} />
      </aside>
    </>
  );
}

function PanelBody({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['photo', id], queryFn: () => api.photo(id) });
  if (!data)
    return (
      <div className="drawer-head">
        <span className="name">불러오는 중…</span>
        <button type="button" className="btn ghost icon-btn" onClick={onClose} aria-label="닫기">
          <IconX />
        </button>
      </div>
    );
  const { photo, book } = data;
  const domain: Domain = photo.domain ?? book?.category ?? '건축';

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
      body: `${photo.filename} — 답사 서재에서만 지워지고, 맥의 원래 사진 파일은 그대로 남습니다.`,
      actions: [
        { label: '취소', value: 'no', kind: 'ghost' },
        { label: '지우기', value: 'yes', kind: 'danger' },
      ],
    });
    if (ans !== 'yes') return;
    try {
      await api.deletePhoto(id);
      onClose();
      void qc.invalidateQueries({ queryKey: ['book', photo.bookId] });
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

  const fail = photo.analysisStatus === 'failed' ? failureInfo(photo) : null;
  const meta = photo.metadata as { camera?: { make?: string; model?: string }; lens?: string };

  return (
    <>
      <div className="drawer-head">
        <span className="name">{photo.filename}</span>
        <button type="button" className="btn ghost sm" onClick={() => void reanalyze()} disabled={photo.analysisStatus === 'pending' || photo.analysisStatus === 'processing'}>
          <IconRefresh /> 다시 분석
        </button>
        <button type="button" className="btn ghost icon-btn danger" onClick={() => void remove()} aria-label="사진 지우기" title="사진 지우기">
          <IconTrash />
        </button>
        <button type="button" className="btn ghost icon-btn" onClick={onClose} aria-label="닫기">
          <IconX />
        </button>
      </div>
      <div className="drawer-body">
        <div className="hero-img">
          <img src={fileUrl(photo.objectKey)} alt={photo.title} />
        </div>

        {fail && (
          <div className="error-box">
            <b>분석 실패 · {fail.label}</b>
            <div className="mono" style={{ marginTop: 4, opacity: 0.85 }}>
              {photo.analysisError}
            </div>
            <div className="hint">{fail.hint}</div>
          </div>
        )}
        {(photo.analysisStatus === 'pending' || photo.analysisStatus === 'processing') && (
          <div className="muted" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <span className="spinner" /> {photo.analysisStatus === 'processing' ? 'AI 가 이 사진을 보고 있습니다…' : '분석할 차례를 기다리는 중'}
          </div>
        )}

        <div className="section">
          <h5>제목</h5>
          <TextField key={`t${photo.updatedAt}`} value={photo.title} placeholder="제목 없음 — 눌러서 적기" className="title-field" onSave={(title) => act(() => api.updatePhoto(id, { title }))} />
        </div>

        <div className="section">
          <h5>
            태그 <span style={{ letterSpacing: 0, textTransform: 'none', fontWeight: 400 }}>· 누르면 빠지고, 아래 칸에 적으면 붙습니다</span>
          </h5>
          <TagChips
            photoId={photo.id}
            tags={photo.tags}
            extra={photo.extraTags}
            large
            onRemove={(t) => void act(() => api.removeTag(id, t))}
            onPromote={(t) => void promote(t)}
          />
          <TagInput domain={domain} existing={[...photo.tags, ...photo.extraTags]} onAdd={(w) => act(() => api.addTag(id, w))} />
          {photo.extraTags.length > 0 && (
            <div className="faint" style={{ fontSize: 12, marginTop: 8 }}>
              점선 칩은 단어장에 없는 보조 태그입니다. <b style={{ color: '#fff' }}>+</b> 를 누르면 단어장에 넣어 표준 태그로 씁니다.
            </div>
          )}
        </div>

        <div className="section">
          <h5>설명</h5>
          <TextField key={`d${photo.updatedAt}`} multiline value={photo.description} placeholder="설명 없음" onSave={(description) => act(() => api.updatePhoto(id, { description }))} />
        </div>

        <CaptionSection data={data} onChange={(p) => apply(p)} />

        <div className="section">
          <h5>사진 속 글자</h5>
          <TextField key={`o${photo.updatedAt}`} multiline value={photo.ocrText} placeholder="읽은 글자 없음" onSave={(ocrText) => act(() => api.updatePhoto(id, { ocrText }))} />
        </div>

        <div className="section">
          <h5>정보</h5>
          <dl className="kv">
            <dt>책</dt>
            <dd>
              {book ? (
                <a href={bookHref(book.id)} onClick={onClose}>
                  {book.title} {book.visitYm ?? ''}
                </a>
              ) : (
                '-'
              )}
            </dd>
            <dt>촬영</dt>
            <dd>{shotTime(photo.capturedAt) || '날짜 정보 없음'}</dd>
            {meta.camera?.model && (
              <>
                <dt>카메라</dt>
                <dd>{[meta.camera.make, meta.camera.model].filter(Boolean).join(' ')}</dd>
              </>
            )}
            <dt>크기</dt>
            <dd>
              {photo.width} × {photo.height}
            </dd>
            <dt>분야</dt>
            <dd>{photo.domain ?? '분석 전'}</dd>
          </dl>
        </div>
      </div>
    </>
  );
}

/** 누르면 고칠 수 있는 글 칸. 칸을 벗어나거나 Enter(제목) / ⌘Enter(긴 글) 로 저장 */
function TextField(props: { value: string; placeholder: string; multiline?: boolean; className?: string; onSave: (v: string) => Promise<void> | void }) {
  const [v, setV] = useState(props.value);
  const save = () => {
    if (v.trim() !== props.value.trim()) void props.onSave(v);
  };
  const common = {
    className: `field ${props.className ?? ''}`,
    value: v,
    placeholder: props.placeholder,
    onBlur: save,
  };
  if (props.multiline)
    return (
      <textarea
        {...common}
        rows={Math.min(10, Math.max(3, v.split('\n').length + 1))}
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

/** 태그 붙이기 칸: 단어장(동의어 포함)에서 자동 완성 */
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
    <div className="tag-input">
      <input
        className="field"
        placeholder="+ 태그 붙이기 (예: 천창, 나무)"
        value={text}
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
          } else if (e.key === 'Enter') {
            e.preventDefault();
            void add(matches[sel]?.tag ?? text);
          } else if (e.key === 'Escape') setText('');
        }}
        aria-label="태그 붙이기"
      />
      {matches.length > 0 && (
        <div className="suggest">
          {matches.map((m, i) => (
            <button key={m.tag} type="button" className={i === sel ? 'on' : ''} onMouseDown={(e) => e.preventDefault()} onClick={() => void add(m.tag)}>
              <span>{m.tag}</span>
              <small>{m.via ? `‘${m.via}’ → 표준 태그` : m.domain}</small>
            </button>
          ))}
        </div>
      )}
    </div>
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
    <div className="section">
      <h5>
        <IconLink /> 작품-캡션 짝 {photo.pairingManual && <span className="chip ghost" style={{ height: 18 }}>손으로 지정</span>}
      </h5>
      {caption && (
        <div className="pair-box">
          <img src={fileUrl(caption.photo.thumbKey)} alt="" />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="t">{caption.summary || '(캡션 글 없음)'}</div>
            <div className="faint" style={{ fontSize: 12 }}>
              이 작품의 캡션 · {caption.photo.filename}
            </div>
          </div>
          <button type="button" className="btn sm" onClick={() => open(caption.photo.id)}>
            보기
          </button>
        </div>
      )}
      {isCaption && artworks.length > 0 && (
        <div className="muted" style={{ fontSize: 12.5 }}>
          이 캡션과 짝인 작품 사진 {artworks.length}장:{' '}
          {artworks.map((a) => (
            <button key={a.id} type="button" className="btn ghost sm" onClick={() => open(a.id)}>
              {a.title || a.filename}
            </button>
          ))}
        </div>
      )}
      {!isCaption && (
        <div className="row" style={{ display: 'flex', gap: 6, marginTop: 8 }}>
          {caption && (
            <button type="button" className="btn sm" onClick={() => void run(() => api.setCaption(photo.id, null))}>
              짝 풀기
            </button>
          )}
          {photo.pairingManual && (
            <button type="button" className="btn sm" onClick={() => void run(() => api.autoCaption(photo.id))}>
              자동으로 되돌리기
            </button>
          )}
        </div>
      )}
    </div>
  );
}
