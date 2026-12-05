import type { VisionProvider } from '../ai/provider';
import type { AppConfig } from '../config';
import type { Db } from '../db/db';
import type { EventBus } from '../events/bus';
import type { AnalysisQueue } from '../queue/worker';
import type { VocabularyStore } from '../vocab/vocabulary';

/** 창구(route)들이 함께 쓰는 것 */
export interface AppContext {
  config: AppConfig;
  db: Db;
  vocabStore: VocabularyStore;
  provider: VisionProvider;
  queue: AnalysisQueue;
  bus: EventBus;
}

/** 사용자에게 보여 줄 한국어 오류 */
export class UserError extends Error {
  constructor(
    message: string,
    public readonly status = 400,
  ) {
    super(message);
    this.name = 'UserError';
  }
}

export const notFound = (what: string) => new UserError(`${what}을(를) 찾을 수 없습니다`, 404);
