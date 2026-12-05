/**
 * 실시간 소식 방송 — 서버 안에서 생긴 일(분석 시작·완료, 사진 추가 등)을 열려 있는 화면 모두에 알린다.
 */
import type { Photo } from '../db/repo/photos';
import type { QueueEvent } from '../queue/worker';

export type LiveEvent =
  | { type: 'queue'; event: QueueEvent }
  | { type: 'photo-added'; photo: Photo }
  | { type: 'photo-updated'; photo: Photo }
  | { type: 'photo-deleted'; photoId: string; bookId: string }
  | { type: 'books-changed' };

export class EventBus {
  private listeners = new Set<(e: LiveEvent) => void>();

  on(listener: (e: LiveEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(e: LiveEvent): void {
    for (const l of this.listeners) {
      try {
        l(e);
      } catch {
        /* 화면 하나의 오류가 다른 화면에 영향을 주지 않게 */
      }
    }
  }

  get size(): number {
    return this.listeners.size;
  }
}
