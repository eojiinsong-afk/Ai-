import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api, fileUrl, type Training } from '../lib/api';
import { go } from '../lib/router';
import { showError, useUi } from '../lib/store';

/**
 * 확인 · AI 훈련 — archivist-keyword-vocab.md 에서 채운 키워드 사전 (SQLite).
 * 분류별 단어 칩 더하기/빼기 · 금지어 · 규칙 · 퓨샷 예시(손으로 고친 도판). 모든 Gemini 요청에 함께 들어간다.
 */
export function TrainingView() {
  const qc = useQueryClient();
  const { data, error } = useQuery({ queryKey: ['training'], queryFn: api.training });
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<Training>, done?: string) => {
    setBusy(true);
    try {
      qc.setQueryData(['training'], await fn());
      if (done) useUi.getState().toast(done);
      if (preview !== null) setPreview((await api.trainingPreview('photo')).text);
    } catch (err) {
      showError(err);
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    const ans = await useUi.getState().ask({
      title: 'AI 훈련 사전을 처음 상태로 되돌릴까요?',
      body: '단어 · 금지어 · 규칙이 archivist-keyword-vocab.md 의 기본값으로 돌아갑니다. 퓨샷 예시(고정한 도판)는 그대로 둡니다.',
      actions: [
        { label: '취소', value: 'no', kind: 'ghost' },
        { label: '기본값으로', value: 'yes', kind: 'danger' },
      ],
    });
    if (ans === 'yes') void run(api.resetTraining, 'AI 훈련 사전을 기본값으로 되돌렸습니다');
  };

  if (error) return <section className="screen"><div className="mono-empty">{(error as Error).message}</div></section>;
  if (!data) return <section className="screen" />;
  const words = data.categories.reduce((n, c) => n + c.groups.reduce((m, g) => m + g.words.length, 0), 0);

  return (
    <section className="screen training-screen" aria-label="AI 훈련">
      <div className="mono-toolbar">
        <span>
          AI 훈련 · 단어 {words} · 금지어 {data.banned.length} · 규칙 {data.rules.length} · 퓨샷 {data.fewshot.length}
        </span>
        <span className="tools">
          <button
            type="button"
            className="text-btn"
            onClick={async () => {
              if (preview !== null) return setPreview(null);
              try {
                setPreview((await api.trainingPreview('photo')).text);
              } catch (err) {
                showError(err);
              }
            }}
          >
            {preview !== null ? '프롬프트 닫기' : 'AI 에게 보내는 글 보기'}
          </button>
          <button type="button" className="text-btn" onClick={() => void reset()} disabled={busy}>
            기본값으로
          </button>
        </span>
      </div>
      {preview !== null && <pre className="training-preview">{preview}</pre>}

      <div className="training-grid">
        {data.categories.map((c) => (
          <section key={c.category} className="training-cat">
            <h2>
              {c.label} <small>{c.groups.reduce((n, g) => n + g.words.length, 0)}</small>
            </h2>
            {c.groups.map((g) => (
              <div key={g.group} className="training-group">
                <h3>{g.group}</h3>
                <div className="chips">
                  {g.words.map((w) => (
                    <span key={w} className="chip">
                      {w}
                      <button type="button" aria-label={`${w} 빼기`} onClick={() => void run(() => api.removeTrainingWord(c.category, w))} disabled={busy}>
                        ×
                      </button>
                    </span>
                  ))}
                  <AddWord placeholder="+ 단어" onAdd={(w) => run(() => api.addTrainingWord(c.category, g.group, w), `'${w}' → ${c.label} / ${g.group}`)} />
                </div>
              </div>
            ))}
          </section>
        ))}

        <section className="training-cat">
          <h2>
            금지어 <small>{data.banned.length}</small>
          </h2>
          <p className="fine">AI 가 써도 키워드에서 빠집니다 (띄어쓰기 무시, 정확히 같은 말만).</p>
          <div className="chips">
            {data.banned.map((w) => (
              <span key={w} className="chip banned">
                {w}
                <button type="button" aria-label={`${w} 빼기`} onClick={() => void run(() => api.removeBanned(w))} disabled={busy}>
                  ×
                </button>
              </span>
            ))}
            <AddWord placeholder="+ 금지어" onAdd={(w) => run(() => api.addBanned(w), `금지어 '${w}' 추가`)} />
          </div>
        </section>

        <RulesEditor rules={data.rules} busy={busy} onSave={(r) => run(() => api.setRules(r), '규칙을 저장했습니다')} />

        <section className="training-cat fewshot">
          <h2>
            퓨샷 예시 <small>{data.fewshot.length}</small>
          </h2>
          <p className="fine">열람 화면의 도판 카드에서 캡션·디테일을 고친 뒤 [□ 퓨샷 예시로 고정] 을 누르면 여기 쌓입니다. 최근 4장까지 사진 + 고친 글이 모든 Gemini 요청에 본보기로 함께 갑니다.</p>
          <ol className="fewshot-list">
            {data.fewshot.map((f) => (
              <li key={f.photoId}>
                <button type="button" className="thumb" onClick={() => {
                  useUi.getState().openPhoto(f.photoId);
                  void api.photo(f.photoId).then((d) => go({ name: 'book', id: d.photo.bookId }), showError);
                }}>
                  <img src={fileUrl(f.thumbKey)} alt="" />
                </button>
                <div>
                  <div className="call">{f.callNumber ?? f.bookTitle}</div>
                  <p>{f.caption || '(캡션 없음)'}</p>
                  <div className="kw">{f.details.map((d) => `#${d}`).join(' ')}</div>
                </div>
                <button type="button" className="text-btn" onClick={() => void run(() => api.setFewshot(f.photoId, false), '퓨샷 예시에서 뺐습니다')} disabled={busy}>
                  고정 풀기
                </button>
              </li>
            ))}
            {data.fewshot.length === 0 && <li className="muted">아직 고정한 예시가 없습니다.</li>}
          </ol>
        </section>
      </div>
    </section>
  );
}

function AddWord({ placeholder, onAdd }: { placeholder: string; onAdd: (w: string) => Promise<void> }) {
  const [w, setW] = useState('');
  return (
    <input
      className="chip-input"
      value={w}
      placeholder={placeholder}
      onChange={(e) => setW(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing && w.trim()) {
          e.preventDefault();
          const word = w.trim();
          setW('');
          void onAdd(word);
        }
      }}
    />
  );
}

function RulesEditor({ rules, busy, onSave }: { rules: string[]; busy: boolean; onSave: (r: string[]) => Promise<void> }) {
  const [text, setText] = useState(rules.join('\n'));
  useEffect(() => setText(rules.join('\n')), [rules]);
  const changed = text.trim() !== rules.join('\n').trim();
  return (
    <section className="training-cat">
      <h2>
        규칙 <small>{rules.length}</small>
      </h2>
      <p className="fine">한 줄에 규칙 하나. 프롬프트 맨 끝에 그대로 붙습니다.</p>
      <textarea className="rules" rows={Math.max(5, rules.length + 2)} value={text} onChange={(e) => setText(e.target.value)} />
      <button type="button" className="text-btn solid" disabled={busy || !changed} onClick={() => void onSave(text.split('\n').map((l) => l.trim()).filter(Boolean))}>
        규칙 저장
      </button>
    </section>
  );
}
