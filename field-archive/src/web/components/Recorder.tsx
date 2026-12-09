import { useEffect, useRef, useState } from 'react';
import { baseAudioMime, clock, micErrorText, pickRecorderMime } from '../lib/recorder';

export interface Recording {
  blob: Blob;
  /** 'audio/mp4' · 'audio/webm' … (codecs 뗀 꼴) */
  mime: string;
  seconds: number;
  url: string;
}

interface SpeechRec {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}

const speechCtor = (): (new () => SpeechRec) | null => {
  const w = window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

/**
 * [● 녹음 시작 / ■ 녹음 정지] — 맥북 마이크로 바로 녹음.
 * getUserMedia + MediaRecorder (Safari audio/mp4, Chrome audio/webm), 시간 표시, 다시 듣기 막대,
 * 되면 브라우저 받아쓰기(ko-KR)로 말한 내용을 미리 보여 준다 (받아쓰기가 없어도 녹음은 된다).
 */
export function Recorder({
  onRecorded,
  onCleared,
  onTranscript,
  busy = false,
  keepPlayback = true,
}: {
  onRecorded: (r: Recording) => void;
  onCleared?: () => void;
  /** 받아쓰기 글을 메모에 넣기 */
  onTranscript?: (text: string) => void;
  busy?: boolean;
  keepPlayback?: boolean;
}) {
  const [phase, setPhase] = useState<'idle' | 'recording' | 'done'>('idle');
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Recording | null>(null);
  const [live, setLive] = useState({ final: '', interim: '' });
  const [listen, setListen] = useState(() => typeof window !== 'undefined' && speechCtor() !== null);
  const rec = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const speech = useRef<SpeechRec | null>(null);
  const started = useRef(0);
  const timer = useRef<number | null>(null);
  const urlRef = useRef<string | null>(null);

  const stopAll = () => {
    if (timer.current !== null) window.clearInterval(timer.current);
    timer.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    try {
      speech.current?.stop();
    } catch {
      /* 이미 멈춤 */
    }
    speech.current = null;
  };
  useEffect(
    () => () => {
      stopAll();
      if (rec.current?.state === 'recording') rec.current.stop();
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [],
  );

  const start = async () => {
    setError('');
    try {
      if (!window.isSecureContext) throw Object.assign(new Error('insecure'), { name: 'InsecureContext' });
      if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('no recorder'), { name: 'NoMediaRecorder' });
      const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      stream.current = s;
      const mime = pickRecorderMime((m) => MediaRecorder.isTypeSupported(m));
      const r = mime ? new MediaRecorder(s, { mimeType: mime }) : new MediaRecorder(s);
      const chunks: Blob[] = [];
      r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      r.onstop = () => {
        const type = baseAudioMime(r.mimeType || mime || 'audio/webm');
        const blob = new Blob(chunks, { type });
        const secs = (Date.now() - started.current) / 1000;
        stopAll();
        if (!blob.size) {
          setPhase('idle');
          setError('녹음된 소리가 없습니다 — 다시 눌러 주세요.');
          return;
        }
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
        const url = URL.createObjectURL(blob);
        urlRef.current = url;
        const out = { blob, mime: type, seconds: secs, url };
        setResult(out);
        setPhase('done');
        onRecorded(out);
      };
      rec.current = r;
      started.current = Date.now();
      setSeconds(0);
      setLive({ final: '', interim: '' });
      r.start(1000);
      timer.current = window.setInterval(() => setSeconds((Date.now() - started.current) / 1000), 250);
      setPhase('recording');
      if (listen) startSpeech();
    } catch (err) {
      stopAll();
      setPhase('idle');
      setError(micErrorText(err));
    }
  };

  const startSpeech = () => {
    const Ctor = speechCtor();
    if (!Ctor) return;
    try {
      const sr = new Ctor();
      sr.lang = 'ko-KR';
      sr.continuous = true;
      sr.interimResults = true;
      sr.onresult = (e) => {
        let interim = '';
        let fin = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i]!;
          if (r.isFinal) fin += r[0].transcript;
          else interim += r[0].transcript;
        }
        setLive((v) => ({ final: (v.final + fin).trimStart(), interim }));
      };
      sr.onerror = () => undefined;
      // 크롬은 말이 끊기면 저절로 멈춘다 — 녹음 중이면 다시 켠다
      sr.onend = () => {
        if (speech.current === sr && rec.current?.state === 'recording') {
          try {
            sr.start();
          } catch {
            /* 무시 */
          }
        }
      };
      sr.start();
      speech.current = sr;
    } catch {
      /* 받아쓰기는 덤 — 실패해도 녹음은 계속 */
    }
  };

  const stop = () => {
    if (rec.current?.state === 'recording') rec.current.stop();
  };
  const clear = () => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    setResult(null);
    setPhase('idle');
    setSeconds(0);
    setLive({ final: '', interim: '' });
    onCleared?.();
  };

  const text = `${live.final}${live.interim ? ` ${live.interim}` : ''}`.trim();
  const canListen = typeof window !== 'undefined' && speechCtor() !== null;

  return (
    <div className={`recorder${phase === 'recording' ? ' rec-on' : ''}`}>
      <div className="rec-row">
        {phase === 'recording' ? (
          <button type="button" className="rec-btn on" onClick={stop}>
            <span className="rec-glyph stop" aria-hidden="true" /> 녹음 정지
          </button>
        ) : (
          <button type="button" className="rec-btn" onClick={() => void start()} disabled={busy}>
            <span className="rec-glyph dot" aria-hidden="true" /> {phase === 'done' ? '다시 녹음' : '녹음 시작'}
          </button>
        )}
        <span className="rec-time" aria-live="polite">
          {phase === 'recording' && <i className="rec-dot-live" aria-hidden="true" />}
          {clock(phase === 'done' && result ? result.seconds : seconds)}
        </span>
        {phase === 'recording' && <span className="rec-meter" aria-hidden="true"><i /></span>}
        {phase === 'done' && (
          <button type="button" className="text-btn" onClick={clear} disabled={busy}>
            지우기
          </button>
        )}
        {canListen && phase !== 'recording' && (
          <label className="rec-opt">
            <input type="checkbox" checked={listen} onChange={(e) => setListen(e.target.checked)} /> 받아쓰기 미리보기
          </label>
        )}
      </div>
      {keepPlayback && phase === 'done' && result && <audio className="rec-play" controls src={result.url} />}
      {(phase === 'recording' || text) && listen && canListen && (
        <p className="rec-live">
          {text || <span className="muted">…</span>}
        </p>
      )}
      {phase === 'done' && text && onTranscript && (
        <button type="button" className="text-btn" onClick={() => onTranscript(text)}>
          ↳ 받아쓴 글을 메모에 넣기
        </button>
      )}
      {error && <p className="rec-error">{error}</p>}
    </div>
  );
}
