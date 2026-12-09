/**
 * 14단계: [키 설정] — Gemini API 키 · 카카오 지도 JavaScript 키를 화면에서 넣는다.
 * 저장하면 서버가 field-archive/.env 에 적고 바로 적용한다 (껐다 켤 필요 없음).
 * Gemini 키는 Google 에 실제로 물어본 결과를, 카카오 키는 화면을 새로 고쳐 지도를 다시 불러온 결과를 보여 준다.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api, type KeysSaved } from '../lib/api';
import { kakaoLoadState } from '../lib/kakao';
import { LOAD_FAIL_TEXT } from '../lib/kakao-diag';
import { reloadAndReopen, useKeys } from '../lib/keys-store';
import { showError, useUi } from '../lib/store';

const GEMINI_URL = 'https://aistudio.google.com/apikey';
const KAKAO_URL = 'https://developers.kakao.com/console/app';

/** 붙여 넣은 값에서 공백·따옴표·이름표를 걷어 낸다 (서버도 한 번 더 다듬는다) */
const tidy = (v: string) =>
  v
    .trim()
    .replace(/^(export\s+)?[A-Z_]+\s*=\s*/, '')
    .replace(/^['"`]+|['"`]+$/g, '')
    .replace(/^(KakaoAK|Bearer)\s+/i, '')
    .trim();

export function KeysModal() {
  const open = useKeys((s) => s.open);
  return open ? <KeysSheet /> : null;
}

function KeysSheet() {
  const qc = useQueryClient();
  const { close, notice, setNotice } = useKeys();
  const info = useQuery({ queryKey: ['keys'], queryFn: api.keys });
  const state = useQuery({ queryKey: ['state'], queryFn: api.state, refetchInterval: 15_000 });
  const [gemini, setGemini] = useState('');
  const [kakao, setKakao] = useState('');
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState<'save' | 'check' | null>(null);
  const [check, setCheck] = useState<KeysSaved['gemini_check']>(() => notice?.gemini ?? null);
  const first = useRef<HTMLInputElement>(null);
  const map = useMapState();

  useEffect(() => {
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);

  const k = info.data;
  const g = tidy(gemini);
  const kk = tidy(kakao);
  const kakaoShapeOk = !kk || /^[0-9a-fA-F]{32}$/.test(kk);
  const origins = [...new Set([...(k?.kakaoOrigins ?? []), window.location.origin])];
  const dirty = !!g || !!kk;

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['config'] });
    void qc.invalidateQueries({ queryKey: ['state'] });
    void qc.invalidateQueries({ queryKey: ['keys'] });
  };

  const save = async () => {
    if (!dirty || busy) return;
    setBusy('save');
    try {
      const r = await api.saveKeys({ ...(g ? { GEMINI_API_KEY: g } : {}), ...(kk ? { VITE_KAKAO_JS_KEY: kk } : {}) });
      const lines: Array<{ ok: boolean; text: string }> = [{ ok: true, text: `${r.saved?.created ? '.env 를 새로 만들어 ' : '.env 에 '}저장했습니다 — ${(r.saved?.keys ?? []).map((x) => (x === 'GEMINI_API_KEY' ? 'Gemini' : '카카오')).join(' · ')}` }];
      if (r.gemini_check) lines.push({ ok: r.gemini_check.ok, text: `Gemini: ${r.gemini_check.message}` });
      setCheck(r.gemini_check);
      setGemini('');
      setKakao('');
      refresh();
      if (kk) {
        lines.push({ ok: true, text: '카카오 키를 바꿔서 화면을 새로 고쳐 지도를 다시 불러왔습니다' });
        reloadAndReopen({ lines, gemini: r.gemini_check, at: Date.now() });
        return;
      }
      setNotice({ lines, gemini: r.gemini_check, at: Date.now() });
      useUi.getState().toast(r.gemini_check?.ok === false ? 'Gemini 키를 저장했지만 연결에 실패했습니다' : '키를 저장했습니다', r.gemini_check?.ok === false ? 'error' : undefined);
    } catch (err) {
      showError(err);
    } finally {
      setBusy(null);
    }
  };

  const recheck = async () => {
    setBusy('check');
    try {
      const r = await api.checkKeys();
      setCheck(r.gemini_check);
      refresh();
    } catch (err) {
      showError(err);
    } finally {
      setBusy(null);
    }
  };

  const copy = (text: string) => {
    void navigator.clipboard?.writeText(text).then(
      () => useUi.getState().toast(`복사했습니다: ${text}`),
      () => useUi.getState().toast('복사하지 못했습니다 — 글자를 직접 드래그해 복사해 주세요', 'error'),
    );
  };

  // 확인 결과가 없으면 서버의 엔진 상태(마지막 요청의 오류)를 따른다
  const ai = state.data?.ai;
  const geminiState =
    check ??
    (k && !k.gemini.set ? { ok: false, message: '키가 없습니다 — 사진 분석이 멈춰 기다리는 중' } : ai && (ai.state === 'error' || ai.state === 'model_missing') ? { ok: false, message: ai.message } : null);

  return (
    <div className="modal-backdrop keys-modal" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <form
        className="keys-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="키 설정"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <header className="keys-head">
          <span className="keys-eyebrow">KEYS / 키 설정</span>
          <button type="button" className="col-tool" onClick={close}>
            × 닫기
          </button>
        </header>
        <p className="keys-lead">
          키는 이 맥의 <code>{k?.envFile ?? 'field-archive/.env'}</code> 에만 저장되고, 저장하면 바로 적용됩니다. 키를 채팅·메일에 붙여 넣지 마세요.
        </p>

        <section className="keys-block">
          <div className="keys-title">
            <span className="keys-no">01</span>
            <b>Gemini API 키</b>
            <small>사진·음성 분석</small>
            <Status ok={k ? (geminiState ? geminiState.ok : k.gemini.set ? null : false) : null} text={!k ? '…' : !k.gemini.set ? 'NO KEY' : geminiState?.ok ? 'CONNECTED' : geminiState ? 'ERROR' : 'SET'} />
          </div>
          <div className="keys-now">
            지금 <code>{k?.gemini.set ? k.gemini.masked : '없음'}</code> · 모델 <code>{k?.gemini.model ?? '…'}</code>
          </div>
          <div className="keys-input">
            <input
              ref={first}
              type={reveal ? 'text' : 'password'}
              value={gemini}
              onChange={(e) => setGemini(e.target.value)}
              placeholder={k?.gemini.set ? '바꿀 때만 새 키를 붙여 넣기' : 'AIza… 로 시작하는 키를 붙여 넣기'}
              autoComplete="off"
              spellCheck={false}
              aria-label="Gemini API 키"
            />
            <button type="button" className="col-tool" onClick={() => setReveal((v) => !v)} aria-pressed={reveal}>
              {reveal ? '가리기' : '보기'}
            </button>
          </div>
          <ol className="keys-steps">
            <li>
              <a href={GEMINI_URL} target="_blank" rel="noreferrer">
                aistudio.google.com/apikey
              </a>{' '}
              열기 → Google 로그인 → <b>Create API key</b> → 복사
            </li>
            <li>위 칸에 붙여 넣고 [저장] — Google 에 바로 물어봐서 결과를 아래에 보여 줍니다</li>
          </ol>
          {geminiState && <div className={`keys-result${geminiState.ok ? ' ok' : ' bad'}`}>{geminiState.message}</div>}
          {k?.gemini.set && (
            <button type="button" className="col-tool" onClick={() => void recheck()} disabled={!!busy}>
              {busy === 'check' && <span className="spinner" />}연결 다시 확인
            </button>
          )}
        </section>

        <section className="keys-block">
          <div className="keys-title">
            <span className="keys-no">02</span>
            <b>카카오 지도 JavaScript 키</b>
            <small>지도·장소 검색</small>
            <Status ok={!k ? null : !k.kakao.set ? false : map.state === 'ok' ? true : map.state === 'fail' ? false : null} text={!k ? '…' : !k.kakao.set ? 'NO KEY' : map.state === 'ok' ? 'MAP OK' : map.state === 'fail' ? 'MAP FAIL' : 'LOADING'} />
          </div>
          <div className="keys-now">
            지금 <code>{k?.kakao.set ? k.kakao.masked : '없음'}</code>
            {k?.kakao.set && <> · 지도 {map.state === 'ok' ? `불러옴${map.ms !== null ? ` (${map.ms}ms)` : ''}` : map.state === 'fail' && map.code ? LOAD_FAIL_TEXT[map.code] : '불러오는 중…'}</>}
          </div>
          <div className="keys-input">
            <input
              type={reveal ? 'text' : 'password'}
              value={kakao}
              onChange={(e) => setKakao(e.target.value)}
              placeholder={k?.kakao.set ? '바꿀 때만 새 키를 붙여 넣기' : '영문·숫자 32자 JavaScript 키'}
              autoComplete="off"
              spellCheck={false}
              aria-label="카카오 JavaScript 키"
              aria-invalid={!kakaoShapeOk}
            />
            <span className={`keys-count${kk && !kakaoShapeOk ? ' bad' : ''}`}>{kk ? `${kk.length}/32` : ''}</span>
          </div>
          {kk && !kakaoShapeOk && <div className="keys-result bad">JavaScript 키는 영문·숫자 32자입니다 (지금 {kk.length}자). REST API 키·네이티브 앱 키가 아닌 'JavaScript 키' 를 복사해 주세요.</div>}
          <ol className="keys-steps">
            <li>
              <a href={KAKAO_URL} target="_blank" rel="noreferrer">
                developers.kakao.com
              </a>{' '}
              → 내 애플리케이션 → 앱 선택(없으면 [애플리케이션 추가]) → <b>앱 키</b> → <b>JavaScript 키</b> 복사
            </li>
            <li>
              같은 앱의 <b>플랫폼 → Web → 사이트 도메인</b>에 아래 주소를 <b>모두</b> 등록:
              <ul className="keys-origins">
                {origins.map((o) => (
                  <li key={o}>
                    <code>{o}</code>
                    <button type="button" className="col-tool" onClick={() => copy(o)}>
                      복사
                    </button>
                  </li>
                ))}
              </ul>
            </li>
            <li>
              <b>제품 설정 → 카카오맵 → 사용 설정 ON</b> (2024년 12월 이후 만든 앱은 꼭)
            </li>
          </ol>
        </section>

        {k?.shellOverrides.length ? (
          <div className="keys-result bad">
            터미널에 {k.shellOverrides.join(', ')} 가 따로 지정돼 있어, 다음에 npm start 할 때 .env 보다 그 값이 먼저 쓰입니다. ~/.zshrc 등에서 그 줄을 지워 주세요.
          </div>
        ) : null}

        {notice && (
          <div className="keys-notice" role="status">
            {notice.lines.map((l, i) => (
              <div key={i} className={l.ok ? 'ok' : 'bad'}>
                {l.ok ? '✔' : '✘'} {l.text}
              </div>
            ))}
          </div>
        )}

        <footer className="keys-foot">
          <span className="keys-hint">{kk ? '카카오 키를 바꾸면 저장 뒤 화면을 새로 고쳐 지도를 다시 불러옵니다' : '터미널에서는 npm run keys 로도 넣을 수 있습니다'}</span>
          <button type="submit" className="sb-btn keys-save" disabled={!dirty || !kakaoShapeOk || !!busy}>
            {busy === 'save' && <span className="spinner" />}저장
          </button>
        </footer>
      </form>
    </div>
  );
}

function Status({ ok, text }: { ok: boolean | null; text: string }) {
  return <span className={`keys-status${ok === null ? '' : ok ? ' ok' : ' bad'}`}>{text}</span>;
}

/** 카카오 지도 불러오기 상태 (지도 열이 불러오는 결과를 그대로 따라 본다) */
function useMapState() {
  const [s, setS] = useState(() => ({ ...kakaoLoadState }));
  useEffect(() => {
    const t = window.setInterval(() => setS((prev) => (prev.state === kakaoLoadState.state && prev.ms === kakaoLoadState.ms ? prev : { ...kakaoLoadState })), 400);
    return () => window.clearInterval(t);
  }, []);
  return s;
}
