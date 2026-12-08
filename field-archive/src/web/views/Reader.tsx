import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import { BibCard } from '../components/BibCard';
import { Dossier } from '../components/Dossier';
import { FilmStrip, frameName, HeroPhoto } from '../components/Film';
import { api } from '../lib/api';
import { useCatalog } from '../lib/catalog-store';
import { useRecordNumbers } from '../lib/queries';
import { showError, useUi } from '../lib/store';
import { useUploads } from '../lib/uploads';
import { RecordStrip } from './Tracks';

/**
 * 확인 · 열람 — 고른 도판 한 장을 크게 (클립 꼬리표 + 칸 번호) · 아래 #141414 밀착 필름 띠 (A1, A2 …).
 * 오른쪽: 서지 카드(녹음 · 메모 · 좌표 · 통합 분석) + 도판 카드(캡션 · 디테일 · 퓨샷 고정).
 * ← → 키로 칸을 옮긴다.
 */
export function Reader({ id }: { id: string }) {
  const qc = useQueryClient();
  const bookQ = useQuery({ queryKey: ['book', id], queryFn: () => api.book(id) });
  const numbers = useRecordNumbers();
  const openPhotoId = useUi((s) => s.openPhotoId);
  const allUploads = useUploads((s) => s.items);
  const uploads = useMemo(() => allUploads.filter((u) => u.bookId === id && (u.status === 'waiting' || u.status === 'uploading')), [allUploads, id]);
  const running = useCatalog((s) => !!s.running[id]);

  const photos = bookQ.data?.photos ?? [];
  const book = bookQ.data?.book ?? null;
  const coverId = book?.coverPhotoId ?? photos[0]?.id ?? null;
  const ids = photos.map((p) => p.id).join(',');
  // 고른 도판이 이 문헌철에 없으면 대표 사진부터
  useEffect(() => {
    const ui = useUi.getState();
    if (photos.length && (!ui.openPhotoId || !photos.some((p) => p.id === ui.openPhotoId))) ui.openPhoto(coverId ?? photos[0]!.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids, coverId]);

  const idx = photos.findIndex((p) => p.id === openPhotoId);
  const shown = idx >= 0 ? photos[idx]! : null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (!photos.length) return;
      e.preventDefault();
      const next = Math.min(photos.length - 1, Math.max(0, (idx < 0 ? 0 : idx) + (e.key === 'ArrowRight' ? 1 : -1)));
      useUi.getState().openPhoto(photos[next]!.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [photos, idx]);

  const setCover = async (photoId: string) => {
    try {
      await api.updateBook(id, { coverPhotoId: photoId });
      void qc.invalidateQueries({ queryKey: ['books'] });
      void qc.invalidateQueries({ queryKey: ['book', id] });
      useUi.getState().toast(`대표 사진을 ${frameName(photos.findIndex((p) => p.id === photoId))} 로 바꿨습니다`);
    } catch (err) {
      showError(err);
    }
  };

  if (bookQ.error)
    return (
      <section className="screen">
        <div className="mono-empty">
          문헌철을 찾을 수 없습니다 — <a href="#/">서고로</a>
        </div>
      </section>
    );
  if (!bookQ.data || !book) return <section className="screen" />;

  return (
    <section className="screen reader" aria-label="열람">
      <RecordStrip data={bookQ.data} no={numbers.get(id) ?? null} />
      <div className="reader-layout">
        <div className="reader-main">
          <HeroPhoto
            photo={shown}
            call={book.callNumber ?? '540.미분류'}
            sub={shown ? `${frameName(idx)} / ${photos.length}` : undefined}
            scanning={shown?.analysisStatus === 'processing' || running}
            caption={shown ? shown.plateCaption || shown.title || shown.filename : undefined}
          />
          <FilmStrip photos={photos} activeId={shown?.id ?? null} coverId={coverId} onPick={(pid) => useUi.getState().openPhoto(pid)} onCover={(pid) => void setCover(pid)} uploads={uploads} />
        </div>
        <div className="reader-side">
          <BibCard book={book} />
          <Dossier photoId={shown?.id ?? null} index={idx + 1} recordNo={book.callNumber} hideVisual />
        </div>
      </div>
    </section>
  );
}
