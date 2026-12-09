import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { type AnnotateContext, annotate, placeWords } from '../lib/annotate';
import { api, type Book } from '../lib/api';
import { regionOf } from '../lib/map-cluster';

/**
 * 13단계 YAMP 식 표시 — 건축 용어·건물 이름은 검은 블록, 지명은 물결 밑줄, 날짜·연도·청구기호는 형광펜.
 * 글은 그대로 두고 화면에서만 칠한다 (복사하면 원문 그대로).
 */
export function Marked({ text, ctx, className }: { text: string; ctx: AnnotateContext; className?: string }) {
  const segs = useMemo(() => annotate(text, ctx), [text, ctx]);
  return (
    <span className={className}>
      {segs.map((s, i) => (s.k ? <mark key={i} className={`mk mk-${s.k}`}>{s.t}</mark> : <span key={i}>{s.t}</span>))}
    </span>
  );
}

/** 이 문헌철에서 칠할 낱말: 훈련 사전(건축 용어) + 채집 디테일 + 분류 + 제목 / 소재지 · 동네 이름 */
export function useMarkContext(book: Pick<Book, 'title' | 'className' | 'dossier' | 'locationAddress'> | null | undefined): AnnotateContext {
  const { data: training } = useQuery({ queryKey: ['training'], queryFn: api.training, staleTime: 60_000 });
  return useMemo(() => {
    const vocab = training?.categories.flatMap((c) => c.groups.flatMap((g) => g.words)) ?? [];
    const d = book?.dossier;
    const keywords = [...vocab, ...(d?.details ?? []), book?.className ?? '', d?.title ?? '', ...titleWords(book?.title)];
    const places = placeWords(d?.location, regionOf(book?.locationAddress));
    return { keywords, places };
  }, [training, book]);
}

/** '세운상가 가동 답사' → ['세운상가'] — 접수 날짜 같은 자동 제목은 빼고, 2글자 넘는 낱말만 */
const titleWords = (t: string | null | undefined) =>
  (t ?? '')
    .replace(/^접수\s.*$/, '')
    .split(/[\s·,/()]+/)
    .filter((w) => w.length >= 3 && /[가-힣A-Za-z]/.test(w) && !/(답사|노트|재답사|기록)$/.test(w));
