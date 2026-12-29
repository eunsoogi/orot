import { insertMeal, type SqlDatabase } from '@orot/storage';
import {
  food,
  hash,
  mealWith,
  photo,
} from '../../../../../../packages/storage/__tests__/mealStorageSupport';
import type { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';

/** Synthetic rows behind repeated Visit Questions: meals, one sent photo and
 * enough earlier AI results for several pages of the shared search. */
export const visitRegenerationMeals = ['김치찌개', '비빔밥', '잔치국수'];
export const visitRegenerationPhoto = {
  id: `photo-reply:${'1'.repeat(32)}`,
  session: 'photo-session',
  submittedAt: '2026-10-06T03:00:00.000Z',
  observation: '손등의 붉은 부위',
} as const;
export const earlierResultCount = 25;
export const earlierResultWord = '합성';
export const earlierResult = (index: number) => `이전 정리 ${index}번`;

/** How much of each kind to store. Everything by default. */
export type VisitRecordAmounts = {
  readonly earlier?: number;
  readonly meals?: number;
  readonly photo?: boolean;
};

export async function seedVisitRegenerationRecords(
  database: SqlDatabase,
  storage: ReturnType<typeof createConversationArtifactStorage>,
  {
    earlier = earlierResultCount,
    meals = visitRegenerationMeals.length,
    photo: sendsPhoto = true,
  }: VisitRecordAmounts = {},
) {
  for (let i = 0; i < earlier; i++) {
    const sessionId = `earlier-${i}`;
    await storage.createSession(sessionId, await storage.currentGeneration());
    await storage.append({
      id: `earlier-turn-${i}`,
      sessionId,
      status: 'complete',
      createdAt: new Date(
        Date.parse('2026-10-05T00:00:00.000Z') + i * 60_000,
      ).toISOString(),
      providerId: 'provider',
      modelId: 'model',
      question: `${earlierResultWord} 질문 ${i}`,
      answer: earlierResult(i),
      sources: [],
      citations: [],
    });
  }
  for (const [i, name] of visitRegenerationMeals.slice(0, meals).entries()) {
    const id = `meal-${i}`;
    const photos = [
      photo(id, 0, hash('abc'[i]!), {
        capturedAt: `2026-10-0${6 - i}T03:34:10.000Z`,
      }),
    ];
    const meal = { ...mealWith(id, photos), menuItems: [food({ name })] };
    await insertMeal(database, meal, photos);
  }
  if (!sendsPhoto) return;
  const { id, session, submittedAt } = visitRegenerationPhoto;
  await storage.createSession(session, await storage.currentGeneration());
  const sent = {
    id,
    photoCount: 1 as const,
    submittedAt,
    createdAt: submittedAt,
    authoredCaption: 'synthetic caption',
    text: 'synthetic answer',
  };
  await storage.writeDirectPhotoReply(session, 0, sent, () => true);
}
