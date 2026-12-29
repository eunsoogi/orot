import type { runWithConversationPhotos } from '../../../healthEvidence/conversationPhotoAnalysis';
import type { prepareMealRecordReader } from '../../../healthEvidence/mealRecordEvidence';
import { sentVisitPhoto } from './visitEarlierResultRecords';

/** The two inputs of Visit Questions that need a grant or an image model.
 * Their rows still come from SQLite. Import this before the scene. */
jest.mock('../../../agent/execution/SettingsConsentReadServices', () => ({
  productionSettingsConsentReadServices: {},
}));
jest.mock('../../../healthEvidence/mealRecordEvidence', () =>
  mockGrantedMeals(),
);
jest.mock('../../../healthEvidence/conversationPhotoAnalysis', () => ({
  runWithConversationPhotos: mockDescribedPhotos,
}));

type MealReader = NonNullable<
  Awaited<ReturnType<typeof prepareMealRecordReader>>
>;
function mockGrantedMeals() {
  const actual = jest.requireActual<
    typeof import('../../../healthEvidence/mealRecordEvidence')
  >('../../../healthEvidence/mealRecordEvidence');
  const { readMealPeriod } =
    jest.requireActual<typeof import('@orot/storage')>('@orot/storage');
  const read = async (...[database, period]: Parameters<MealReader>) => {
    const stored = await readMealPeriod(database, period, false);
    return {
      modelFacts: stored.records.map(meal => actual.mealModelFact(meal)),
      sources: stored.records.map(({ id, occurredAt }) => ({
        id,
        label: '합성 식사',
        occurredAt,
      })),
      omittedCount: stored.omittedCount,
      isCurrent: () => true,
    };
  };
  const grant = { permitted: true, isCurrent: () => true };
  return {
    ...actual,
    prepareMealRecordReader: async () => Object.assign(read, grant),
  };
}

async function mockDescribedPhotos(
  input: Parameters<typeof runWithConversationPhotos<unknown>>[0],
) {
  const { openLocalAgentMemoryDatabase } = jest.requireMock<
    typeof import('../../../storage/secureDatabase')
  >('../../../storage/secureDatabase');
  const database = await openLocalAgentMemoryDatabase();
  const { rows } = await database.execute(
    'SELECT id FROM conversation_direct_photo_replies',
  );
  const id = 'photo-1';
  const sources = rows.map(row => ({
    id,
    replyId: String(row.id),
    position: 1,
    submittedAt: sentVisitPhoto.submittedAt,
    label: '합성 사진',
  }));
  const value = await input.generate(
    rows.map(() => ({ id, visualObservation: sentVisitPhoto.observation })),
    input.signal,
    { sources },
    () => true,
    async () => true,
  );
  return input.publish(value, { sources });
}
