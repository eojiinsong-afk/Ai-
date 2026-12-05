import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import { IconBack, IconRefresh, IconTrash } from '../components/Icons';
import { PhotoCard, UploadCard } from '../components/PhotoCard';
import { api, type Book, type Domain } from '../lib/api';
import { dropOnBook, groupsFromPicked } from '../lib/drop-actions';
import { domainLabel } from '../lib/format';
import { go } from '../lib/router';
import { showError, useUi } from '../lib/store';
import { useUploads } from '../lib/uploads';

export function BookDetail({ id }: { id: string }) {
  const qc = useQueryClient();
  const { data, error, isLoading } = useQuery({ queryKey: ['book', id], queryFn: () => api.book(id) });
  const allUploads = useUploads((s) => s.items);
  const clearFinished = useUploads((s) => s.clearFinished);
  const uploads = useMemo(() => allUploads.filter((u) => u.bookId === id), [allUploads, id]);
  const fileInput = useRef<HTMLInputElement>(null);

  if (isLoading) return null;
  if (error || !data)
    return (
      <div className="empty-state glass">
        <b className="num">NOT FOUND</b>
        <a href="#/">← LIBRARY</a>
      </div>
    );

  const { book, photos } = data;
  // 실시간 소식으로 사진 상태가 바뀌므로 개수는 사진 목록에서 바로 센다
  const counts = { pending: 0, processing: 0, done: 0, failed: 0 };
  for (const p of photos) counts[p.analysisStatus]++;
  const paired = new Set(data.pairs.map((p) => p.artworkId));
  const total = photos.length;
  const finished = counts.done + counts.failed;
  const active = uploads.filter((u) => u.status === 'waiting' || u.status === 'uploading');
  const dup = uploads.filter((u) => u.status === 'duplicate');
  const skipped = uploads.filter((u) => u.status === 'skipped');
  const failedUp = uploads.filter((u) => u.status === 'error');

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['book', id] });
    void qc.invalidateQueries({ queryKey: ['books'] });
  };

  const reanalyzeAll = async (reason: 'category' | 'button') => {
    const ui = useUi.getState();
    const go1 = await ui.ask({
      title: reason === 'category' ? '이 책 사진을 새 분야 기준으로 다시 분석할까요?' : '이 책 사진을 모두 다시 분석할까요?',
      body:
        reason === 'category'
          ? `분야를 '${data.book.category === '건축' ? '전시' : '건축'}'(으)로 바꿨습니다. 다시 분석하면 그 분야에 맞는 방식으로 제목과 태그를 새로 붙입니다.`
          : 'AI 가 제목·태그·설명을 처음부터 다시 붙입니다.',
      actions: [
        { label: '그대로 두기', value: 'no', kind: 'ghost' },
        { label: '다시 분석', value: 'yes', kind: 'primary' },
      ],
    });
    if (go1 !== 'yes') return;
    let includeEdited = false;
    if (data.editedCount > 0) {
      const ans = await ui.ask({
        title: `손으로 고친 사진 ${data.editedCount}장도 다시 분석할까요?`,
        body: '고친 사진까지 다시 분석하면 직접 고친 제목·태그가 AI 결과로 바뀝니다.',
        actions: [
          { label: '고친 사진도 포함', value: 'all', kind: 'danger' },
          { label: '고친 사진은 빼고', value: 'skip', kind: 'primary' },
        ],
      });
      if (ans === null) return;
      includeEdited = ans === 'all';
    }
    try {
      const r = await api.reanalyzeBook(id, { includeEdited });
      ui.toast(`사진 ${r.queued}장을 다시 분석합니다${r.skippedEdited ? ` (고친 사진 ${r.skippedEdited}장은 그대로)` : ''}`);
      refresh();
    } catch (err) {
      showError(err);
    }
  };

  const changeCategory = async (category: Domain) => {
    if (category === book.category) return;
    try {
      await api.updateBook(id, { category });
      refresh();
      if (total > 0) await reanalyzeAll('category');
    } catch (err) {
      showError(err);
    }
  };

  const removeBook = async () => {
    const ans = await useUi.getState().ask({
      title: `'${book.title}' 책을 지울까요?`,
      body: `책 안의 사진 ${total}장도 함께 지워집니다. 원래 사진 파일(맥의 폴더)은 그대로 남습니다.`,
      actions: [
        { label: '취소', value: 'no', kind: 'ghost' },
        { label: '책 지우기', value: 'yes', kind: 'danger' },
      ],
    });
    if (ans !== 'yes') return;
    try {
      await api.deleteBook(id);
      useUi.getState().toast(`'${book.title}' 책을 지웠습니다`);
      void qc.invalidateQueries({ queryKey: ['books'] });
      go({ name: 'library' });
    } catch (err) {
      showError(err);
    }
  };

  return (
    <>
      <div className="crumbs">
        <a href="#/">
          <IconBack /> LIBRARY
        </a>
        <span>/</span>
        <span>{domainLabel(book.category)}</span>
      </div>

      <div className="book-head">
        <div style={{ minWidth: 0 }}>
          <EditableTitle book={book} onSaved={refresh} />
          <div className="sub">
            <div className="seg" role="radiogroup" aria-label="분야">
              {(['건축', '전시'] as const).map((c) => (
                <button key={c} type="button" className={book.category === c ? 'on' : ''} onClick={() => void changeCategory(c)} role="radio" aria-checked={book.category === c}>
                  {domainLabel(c)}
                </button>
              ))}
            </div>
            <span>{total} PHOTOS</span>
            {counts.pending + counts.processing > 0 && <span style={{ color: '#ffb3a8' }}>{counts.pending + counts.processing} LEFT</span>}
            {data.pairs.length > 0 && <span>{data.pairs.length} CAPTION PAIRS</span>}
            {data.editedCount > 0 && <span className="faint">{data.editedCount} EDITED</span>}
          </div>
        </div>
        <div className="tools">
          {counts.failed > 0 && (
            <button
              type="button"
              className="btn primary"
              onClick={async () => {
                try {
                  const r = await api.reanalyzeBook(id, { onlyFailed: true });
                  useUi.getState().toast(`실패한 사진 ${r.queued}장을 다시 분석합니다`);
                  refresh();
                } catch (err) {
                  showError(err);
                }
              }}
            >
              <IconRefresh /> RETRY {counts.failed} FAILED
            </button>
          )}
          <button type="button" className="btn" onClick={() => fileInput.current?.click()}>
            ADD PHOTOS
          </button>
          <button type="button" className="btn ghost" onClick={() => void reanalyzeAll('button')} disabled={total === 0} title="모두 다시 분석">
            <IconRefresh />
          </button>
          <button type="button" className="btn ghost danger" onClick={() => void removeBook()} title="책 지우기">
            <IconTrash />
          </button>
          <input
            ref={fileInput}
            type="file"
            hidden
            multiple
            accept="image/*,.heic,.heif,.dng"
            onChange={(e) => {
              if (e.target.files?.length) dropOnBook(id, groupsFromPicked(e.target.files));
              e.target.value = '';
            }}
          />
        </div>
      </div>

      {total > 0 && (
        <div className="progressbar" title={`분석 ${finished}/${total}`}>
          <i style={{ width: `${(finished / total) * 100}%` }} />
        </div>
      )}

      {(active.length > 0 || dup.length + skipped.length + failedUp.length > 0) && (
        <div className="upload-note">
          {active.length > 0 && (
            <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
              <span className="spinner" /> UPLOADING {active.length}
            </span>
          )}
          {dup.length > 0 && <span title={dup.map((d) => `${d.name}: ${d.message}`).join('\n')}>{dup.length} DUPLICATES SKIPPED</span>}
          {skipped.length > 0 && <span title={skipped.map((d) => `${d.name}: ${d.message}`).join('\n')}>{skipped.length} NON-PHOTOS SKIPPED</span>}
          {failedUp.length > 0 && (
            <span style={{ color: '#ffb3a8' }} title={failedUp.map((d) => `${d.name}: ${d.message}`).join('\n')}>
              {failedUp.length} FAILED — {failedUp[0]!.message}
            </span>
          )}
          {active.length === 0 && (
            <button type="button" className="btn ghost sm" onClick={() => clearFinished(id)}>
              CLOSE
            </button>
          )}
        </div>
      )}

      {total === 0 && active.length === 0 ? (
        <div className="empty-state glass">
          <b className="num">EMPTY</b>
          사진이나 폴더를 끌어다 놓으면 이 책에 바로 들어갑니다.
        </div>
      ) : (
        <div className="grid">
          {photos.map((p, i) => (
            <PhotoCard key={p.id} index={i + 1} photo={p} paired={paired.has(p.id)} />
          ))}
          {active.map((u) => (
            <UploadCard key={u.id} item={u} />
          ))}
        </div>
      )}
    </>
  );
}

/** 책 제목·연월 바로 고치기 (누르면 입력칸, Enter 저장, Esc 취소) */
function EditableTitle({ book, onSaved }: { book: Book; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(book.title);
  const [ym, setYm] = useState(book.visitYm ?? '');
  const save = async () => {
    try {
      await api.updateBook(book.id, { title, visitYm: ym.trim() || null });
      setEditing(false);
      onSaved();
    } catch (err) {
      showError(err);
    }
  };
  if (!editing)
    return (
      <h1
        onClick={() => {
          setTitle(book.title);
          setYm(book.visitYm ?? '');
          setEditing(true);
        }}
        title="눌러서 고치기"
      >
        {book.title}
        <span className="ym">{book.visitYm ?? ''}</span>
      </h1>
    );
  return (
    <form
      style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      onKeyDown={(e) => e.key === 'Escape' && setEditing(false)}
    >
      <input className="field title-input" value={title} autoFocus onChange={(e) => setTitle(e.target.value)} aria-label="책 이름" />
      <input className="field" style={{ width: 120 }} value={ym} placeholder="2026.03" onChange={(e) => setYm(e.target.value)} aria-label="방문 연월" />
      <button type="submit" className="btn primary">
        SAVE
      </button>
      <button type="button" className="btn ghost" onClick={() => setEditing(false)}>
        CANCEL
      </button>
    </form>
  );
}
