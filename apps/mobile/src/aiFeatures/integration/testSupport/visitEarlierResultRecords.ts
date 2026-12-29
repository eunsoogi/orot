import { insertMeal, type SqlDatabase } from '@orot/storage';
import {
  food,
  hash,
  mealWith,
  photo,
} from '../../../../../../packages/storage/__tests__/mealStorageSupport';
import type { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';

/** Synthetic rows that a Visit Questions run may read beside the health
 * records: earlier AI results, one photo sent in Conversation and one meal. */
export const sentVisitPhoto = {
  id: `photo-reply:${'1'.repeat(32)}`,
  session: 'photo-session',
  submittedAt: '2026-10-06T03:00:00.000Z',
  observation: '손등의 붉은 부위',
} as const;
export const visitMealName = '비빔밥';
export const earlierResultQuery = '합성';

export type VisitRows = {
  readonly earlier: number;
  readonly photo?: boolean;
  readonly meal?: boolean;
};

export async function seedVisitRows(
  database: SqlDatabase,
  storage: ReturnType<typeof createConversationArtifactStorage>,
  rows: VisitRows,
) {
  for (let i = 0; i < rows.earlier; i++) {
    const sessionId = `earlier-${i}`;
    await storage.createSession(sessionId, await storage.currentGeneration());
    await storage.append({
      id: `earlier-turn-${i}`,
      sessionId,
      status: 'complete',
      createdAt: new Date(Date.UTC(2026, 9, 5, 0, i)).toISOString(),
      providerId: 'provider',
      modelId: 'model',
      question: `${earlierResultQuery} 질문 ${i}`,
      answer: `이전 정리 ${i}`,
      sources: [],
      citations: [],
    });
  }
  if (rows.meal) {
    const photos = [
      photo('meal-1', 0, hash('a'), { capturedAt: '2026-10-06T03:34:10.000Z' }),
    ];
    const menuItems = [food({ name: visitMealName })];
    await insertMeal(
      database,
      { ...mealWith('meal-1', photos), menuItems },
      photos,
    );
  }
  if (!rows.photo) return;
  const { id, session, submittedAt } = sentVisitPhoto;
  await storage.createSession(session, await storage.currentGeneration());
  await storage.writeDirectPhotoReply(
    session,
    0,
    {
      id,
      photoCount: 1,
      submittedAt,
      createdAt: submittedAt,
      authoredCaption: 'synthetic caption',
      text: 'synthetic answer',
    },
    () => true,
  );
}
