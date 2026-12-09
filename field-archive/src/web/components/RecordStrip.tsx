import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { api, type Book, type BookDetail, type Domain, ledgerUrl } from '../lib/api';
import { dropOnBook, groupsFromPicked } from '../lib/drop-actions';
import { ALL_TRACKS } from '../lib/queries';
import { pad } from '../lib/records';
import { go } from '../lib/router';
import { showError, useUi } from '../lib/store';
import { useTray } from '../lib/tray-store';
import { useUploads } from '../lib/uploads';

/** 레코드 머리줄: 제목·연월 고치기, 분야(바꾸면 다시 분석 확인), 사진 더하기, 다시 분석, 지우기, 진행 막대, 올리기 현황 */
export function RecordStrip({ data, no }: { data: BookDetail; no: string | null }) {
  const qc = useQueryClient();
  const { book, photos } = data;
  const id = book.id;
  const fileInput = useRef<HTMLInputElement>(null);
  const allUploads = useUploads((s) => s.items);
  const clearFinished = useUploads((s) => s.clearFinished);
  const uploads = allUploads.filter((u) => u.bookId === id);
  const active = uploads.filter((u) => u.status === 'waiting' || u.status === 'uploading');
  const dup = uploads.filter((u) => u.status === 'duplicate');
  const skipped = uploads.filter((u) => u.status === 'skipped');
  const failedUp = uploads.filter((u) => u.status === 'error');

  // 실시간 소식으로 사진 상태가 바뀌므로 개수는 사진 목록에서 바로 센다
  const counts = { pending: 0, processing: 0, done: 0, failed: 0 };
  for (const p of photos) counts[p.analysisStatus]++;
  const total = photos.length;
  const finished = counts.done + counts.failed;

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['book', id] });
    void qc.invalidateQueries({ queryKey: ['books'] });
  };

  const reanalyzeAll = async (reason: 'category' | 'button') => {
    const ui = useUi.getState();
    const go1 = await ui.ask({
      title: reason === 'category' ? '이 프로젝트 사진을 새 분야 기준으로 다시 분석할까요?' : '이 프로젝트 사진을 모두 다시 분석할까요?',
      body:
        reason === 'category'
          ? `분야를 '${book.category === '건축' ? '전시' : '건축'}'(으)로 바꿨습니다. 다시 분석하면 그 분야에 맞는 방식으로 제목과 태그를 새로 붙입니다.`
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
      title: `'${book.title}' 프로젝트를 지울까요?`,
      body: `프로젝트 안의 사진 ${total}장도 함께 지워집니다. 원래 사진 파일(맥의 폴더)은 그대로 남습니다.`,
      actions: [
        { label: '취소', value: 'no', kind: 'ghost' },
        { label: '문헌철 지우기', value: 'yes', kind: 'danger' },
      ],
    });
    if (ans !== 'yes') return;
    try {
      await api.deleteBook(id);
      useUi.getState().toast(`'${book.title}' 프로젝트를 지웠습니다`);
      void qc.invalidateQueries({ queryKey: ['books'] });
      void qc.invalidateQueries({ queryKey: ['search', ALL_TRACKS] });
      go({ name: 'library' });
    } catch (err) {
      showError(err);
    }
  };

  return (
    <div className="record-strip">
      <div className="record-row">
        <div className="record-id">
          <a className="record-back" href="#/" title="서고함으로">
            ← 서고함
          </a>
          <span className="ledger-no">{book.callNumber ?? no ?? '···'}</span>
          <EditableTitle book={book} onSaved={refresh} />
        </div>
        <div className="record-tools">
          <div className="filter-tabs" role="radiogroup" aria-label="분야">
            {(['건축', '전시'] as const).map((c) => (
              <button key={c} type="button" className={`filter-tab${book.category === c ? ' active' : ''}`} role="radio" aria-checked={book.category === c} onClick={() => void changeCategory(c)}>
                {c === '건축' ? 'ARCH' : 'EXH'}
              </button>
            ))}
          </div>
          {counts.failed > 0 && (
            <button
              type="button"
              className="action-btn signal-btn"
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
              RETRY {pad(counts.failed, 2)} FAILED
            </button>
          )}
          <button type="button" className="action-btn tray-btn" onClick={() => void useTray.getState().addRecords([id])} disabled={total === 0}>
            + 문헌철 전체 담기
          </button>
          <a className="action-btn" href={ledgerUrl({ books: [id] })} download title="이 문헌철의 기록대장 CSV">
            ⤓ CSV
          </a>
          <button type="button" className="action-btn primary" onClick={() => fileInput.current?.click()}>
            <span className="mini-cross" />
            도판 추가
          </button>
          <button type="button" className="action-btn" onClick={() => void reanalyzeAll('button')} disabled={total === 0}>
            ↻ RE-ANALYZE ALL
          </button>
          <button type="button" className="action-btn danger" onClick={() => void removeBook()}>
            × DELETE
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
      <div className="record-readout">
        <span>
          <b>{pad(total, 2)}</b> PHOTOS
        </span>
        <span>
          <b className="signal">{pad(counts.pending + counts.processing, 2)}</b> LEFT
        </span>
        {data.pairs.length > 0 && (
          <span>
            <b>{pad(data.pairs.length, 2)}</b> CAPTION PAIRS
          </span>
        )}
        {data.editedCount > 0 && (
          <span>
            <b>{pad(data.editedCount, 2)}</b> EDITED
          </span>
        )}
        <div className="progress record-progress" title={`분석 ${finished}/${total}`}>
          <i style={{ width: `${total ? (finished / total) * 100 : 0}%` }} />
        </div>
        <span>
          {finished}/{total}
        </span>
      </div>
      {(active.length > 0 || dup.length + skipped.length + failedUp.length > 0) && (
        <div className="upload-note">
          {active.length > 0 && (
            <span>
              <span className="spinner" /> UPLOADING {pad(active.length, 2)}
            </span>
          )}
          {dup.length > 0 && <span title={dup.map((d) => `${d.name}: ${d.message}`).join('\n')}>{dup.length} DUPLICATES SKIPPED</span>}
          {skipped.length > 0 && <span title={skipped.map((d) => `${d.name}: ${d.message}`).join('\n')}>{skipped.length} NON-PHOTOS SKIPPED</span>}
          {failedUp.length > 0 && (
            <span className="signal" title={failedUp.map((d) => `${d.name}: ${d.message}`).join('\n')}>
              {failedUp.length} FAILED — {failedUp[0]!.message}
            </span>
          )}
          {active.length === 0 && (
            <button type="button" className="sort-btn" onClick={() => clearFinished(id)}>
              CLOSE ×
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** 레코드 제목·연월 바로 고치기 (누르면 입력칸, Enter 저장, Esc 취소) */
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
      <h2
        className="record-title"
        onClick={() => {
          setTitle(book.title);
          setYm(book.visitYm ?? '');
          setEditing(true);
        }}
        title="눌러서 고치기"
      >
        {book.title}
        <span className="ym">{book.visitYm ?? '----.--'}</span>
      </h2>
    );
  return (
    <form
      className="record-edit"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      onKeyDown={(e) => e.key === 'Escape' && setEditing(false)}
    >
      <input className="add-tag-input title" value={title} autoFocus onChange={(e) => setTitle(e.target.value)} aria-label="프로젝트 이름" />
      <input className="add-tag-input ym" value={ym} placeholder="2026.03" onChange={(e) => setYm(e.target.value)} aria-label="방문 연월" />
      <button type="submit" className="action-btn signal-btn">
        SAVE
      </button>
      <button type="button" className="action-btn" onClick={() => setEditing(false)}>
        CANCEL
      </button>
    </form>
  );
}
