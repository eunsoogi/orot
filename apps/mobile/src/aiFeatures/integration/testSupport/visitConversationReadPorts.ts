import type { runWithConversationPhotos } from '../../../healthEvidence/conversationPhotoAnalysis';
import type { prepareMealRecordReader } from '../../../healthEvidence/mealRecordEvidence';
import { visitRegenerationPhoto as sent } from './visitRegenerationRecords';

/** `jest.mock` factories for the two inputs of Visit Questions that need a
 * grant or an image model. The rows still come from the real SQLite. */
export function grantedMealRecords() {
  const actual = jest.requireActual<
    typeof import('../../../healthEvidence/mealRecordEvidence')
  >('../../../healthEvidence/mealRecordEvidence');
  const { readMealPeriod } =
    jest.requireActual<typeof import('@orot/storage')>('@orot/storage');
  type Reader = NonNullable<
    Awaited<ReturnType<typeof prepareMealRecordReader>>
  >;
  const read = async (...[tx, period]: Parameters<Reader>) => {
    const { records, omittedCount } = await readMealPeriod(tx, period, false);
    const meals = records.filter(meal => meal.menuNames.length);
    return {
      modelFacts: meals.map(meal => actual.mealModelFact(meal)),
      sources: meals.map(({ id, occurredAt }) => ({
        id,
        label: '합성 식사',
        occurredAt,
      })),
      omittedCount,
      isCurrent: () => true,
    };
  };
  const granted = { permitted: true, isCurrent: () => true };
  return {
    ...actual,
    prepareMealRecordReader: async () => Object.assign(read, granted),
  };
}

export function describedSentPhotos() {
  type Input = Parameters<typeof runWithConversationPhotos<unknown>>[0];
  return {
    ...jest.requireActual<
      typeof import('../../../healthEvidence/conversationPhotoAnalysis')
    >('../../../healthEvidence/conversationPhotoAnalysis'),
    runWithConversationPhotos: async (input: Input) => {
      const { openLocalAgentMemoryDatabase } = jest.requireMock<
        typeof import('../../../storage/secureDatabase')
      >('../../../storage/secureDatabase');
      const { rows } = await (
        await openLocalAgentMemoryDatabase()
      ).execute(
        `SELECT p.id FROM conversation_direct_photo_replies p
         JOIN conversation_artifact_sessions s ON s.id = p.session_id AND s.hidden = 0`,
      );
      const value = await input.generate(
        rows.map(() => ({ id: 'p1', visualObservation: sent.observation })),
        {
          sources: rows.map(row => ({
            id: 'p1',
            replyId: String(row.id),
            position: 1,
            submittedAt: sent.submittedAt,
            label: '합성 사진',
          })),
        } as never,
        () => true,
      );
      return { value };
    },
  };
}
