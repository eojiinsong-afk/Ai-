/**
 * 12단계: AI 훈련 패널 창구
 *  · GET    /api/training                 사전·금지어·규칙·고정 예시
 *  · POST   /api/training/words           { category, group, word }  어휘 넣기
 *  · DELETE /api/training/words           { category, word }         어휘 빼기
 *  · POST   /api/training/banned          { word }   금지어 넣기
 *  · DELETE /api/training/banned          { word }   금지어 빼기
 *  · PUT    /api/training/rules           { rules: string[] }
 *  · POST   /api/training/reset           기본 사전으로 되돌리기
 *  · POST   /api/photos/:id/fewshot       { pinned }  고친 도판을 고정 예시로
 *  · GET    /api/training/preview         지금 지시문에 붙는 글 (확인용)
 */
import type { FastifyInstance } from 'fastify';
import { addBanned, addWord, getTraining, removeBanned, removeWord, resetTraining, setFewshot, setRules, trainingSystemText } from '../archivist/training';
import { getPhoto } from '../db/repo/photos';
import { type AppContext, notFound, UserError } from './context';

const wrap = <T>(fn: () => T): T => {
  try {
    return fn();
  } catch (err) {
    throw err instanceof UserError ? err : new UserError((err as Error).message);
  }
};

export function trainingRoutes(app: FastifyInstance, ctx: AppContext) {
  const { db, bus } = ctx;
  const changed = () => {
    bus.emit({ type: 'training-changed' });
    return getTraining(db);
  };

  app.get('/api/training', async () => getTraining(db));
  app.get<{ Querystring: { mode?: string } }>('/api/training/preview', async (req) => ({ text: trainingSystemText(db, req.query.mode === 'photo' ? 'photo' : 'dossier') }));

  app.post<{ Body: { category?: string; group?: string; word?: string } }>('/api/training/words', async (req) => {
    wrap(() => addWord(db, req.body?.category ?? '', req.body?.group ?? '', req.body?.word ?? ''));
    return changed();
  });
  app.delete<{ Body: { category?: string; word?: string } }>('/api/training/words', async (req) => {
    removeWord(db, req.body?.category ?? '', req.body?.word ?? '');
    return changed();
  });
  app.post<{ Body: { word?: string } }>('/api/training/banned', async (req) => {
    wrap(() => addBanned(db, req.body?.word ?? ''));
    return changed();
  });
  app.delete<{ Body: { word?: string } }>('/api/training/banned', async (req) => {
    removeBanned(db, req.body?.word ?? '');
    return changed();
  });
  app.put<{ Body: { rules?: unknown } }>('/api/training/rules', async (req) => {
    wrap(() => setRules(db, req.body?.rules));
    return changed();
  });
  app.post('/api/training/reset', async () => {
    resetTraining(db);
    return changed();
  });
  app.post<{ Params: { id: string }; Body: { pinned?: boolean } }>('/api/photos/:id/fewshot', async (req) => {
    if (!getPhoto(db, req.params.id)) throw notFound('도판');
    setFewshot(db, req.params.id, req.body?.pinned !== false);
    return changed();
  });
}
