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
  | { type: 'books-changed' }
  /** 12단계: AI 훈련 패널이 바뀜 */
  | { type: 'training-changed' }
  /** 9단계: 통합 문헌 분석이 끝남/실패 */
  | { type: 'dossier'; bookId: string; status: 'done' | 'failed'; callNumber?: string; error?: string }
  /** 9단계: 서고 색인에 없던 분류가 처음 생김 */
  | { type: 'class-registered'; name: string; callNumber: string; bookId: string }
  /** 14단계: [키 설정] 으로 키가 바뀜 */
  | { type: 'settings-changed'; keys: string[] }
  /** 15단계: [AirDrop 받기] 켜짐/꺼짐 · 새 파일이 다 받아짐 */
  | { type: 'airdrop'; on: boolean; dir: string }
  | { type: 'airdrop-file'; id: string; name: string; kind: 'image' | 'text'; size: number }
  /** 시연 저장본으로 되돌렸다 → 열린 화면은 모두 새로 고친다 */
  | { type: 'demo-reset'; stoppedAnalysis: boolean };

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
