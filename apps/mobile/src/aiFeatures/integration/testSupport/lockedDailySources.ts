import { insertMeal, readMealPeriod, runMigrations } from '@orot/storage';
import {
  food,
  hash,
  mealWith,
  photo,
} from '../../../../../../packages/storage/__tests__/mealStorageSupport';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { mealModelFact } from '../../../healthEvidence/mealRecordEvidence';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { seedCalendarDailyReport } from '../../../storage/testSupport/calendarDailyReportSeed';
import { dailyReportRecoveryFixture } from '../../../storage/testSupport/dailyReportRecoveryFixture';
import { fingerprint } from '../evidenceUtils';
import { createAiFeatureServices } from '../featureServices';
import { openLockedSourceDatabase } from './openLockedSourceDatabase';
import type { syntheticFileModel } from './selectedFileTurnModels';

const at = '2035-01-01T03:00:00.000Z';
const photoReply = `photo-reply:${'3'.repeat(32)}`;
type Model = ReturnType<typeof syntheticFileModel>;

/** Two saved reports. One cites a record, a photo and a meal, and the other a
 * record and an event of the system calendar, which the calling test mocks. */
export async function seedLockedDailyReport(
  file: string,
  cites: 'photo and meal' | 'calendar',
) {
  const { database, close } = openSqliteTestDatabase(file);
  try {
    await runMigrations(database);
    if (cites === 'calendar')
      return (
        await seedCalendarDailyReport(database, {
          bookmarked: false,
          citeCalendar: true,
        })
      ).identity;
    const store = createConversationArtifactStorage(database);
    await store.createSession('owned', await store.currentGeneration());
    await store.writeDirectPhotoReply(
      'owned',
      0,
      {
        id: photoReply,
        photoCount: 1,
        submittedAt: at,
        createdAt: at,
        authoredCaption: 'Synthetic caption',
        text: 'Synthetic reply',
      },
      () => true,
    );
    const { candidate } = await dailyReportRecoveryFixture(database);
    const pictures = [photo('lunch', 0, hash('c'))];
    const lunch = food({ name: 'Synthetic lunch' });
    await insertMeal(
      database,
      { ...mealWith('lunch', pictures), occurredAt: at, menuItems: [lunch] },
      pictures,
    );
    const eaten = await readMealPeriod(database, {
      fromInclusive: at,
      toExclusive: '2035-01-01T03:00:00.001Z',
      limit: 1,
    });
    const meal = eaten.records[0]!;
    const { occurredAt } = meal;
    const rows = [
      {
        source: 'conversation_image',
        recordId: `${photoReply}#1`,
        revision: 'sent-jpeg-v1',
        occurrence: { startInclusive: at },
        ingestedAt: at,
      },
      {
        source: 'meal',
        recordId: 'lunch',
        revision: fingerprint({ ...mealModelFact(meal), occurredAt }),
        occurrence: { startInclusive: occurredAt },
        ingestedAt: at,
      },
    ] as const;
    const { sourceSnapshot } = candidate.context;
    const context = {
      ...candidate.context,
      sourceSnapshot: {
        ...sourceSnapshot,
        records: [...sourceSnapshot.records, ...rows],
      },
    };
    const report = {
      ...candidate.result.report,
      supportedContext: rows.map(({ source, recordId }) => ({
        section: 'history',
        text:
          source === 'meal'
            ? 'Synthetic lunch'
            : 'Synthetic photo: saved observation',
        sourceReferences: [{ source, recordId }],
      })),
    };
    const saved = await createDailyReportStorage(database).save(
      { ...candidate, context, result: { status: 'completed', report } },
      new AbortController().signal,
    );
    if (saved.status !== 'saved') throw new Error('Not saved.');
    return context.identity;
  } finally {
    close();
  }
}

/** Starts the app's own services over the file, as after a restart. */
export function startDailyServices(file: string, model: Model) {
  const { close, loadLocalData } = openLockedSourceDatabase(file);
  const { provider, modelId } = model;
  const services = createAiFeatureServices(
    { authorize: async () => 'authorized' },
    {
      loadLocalData,
      selectedAi: {
        selectionStore: {
          load: async () => ({ providerId: provider.id, modelId }),
          save: async () => {},
          clear: async () => {},
        },
      } as never,
    },
  );
  return { services, close };
}
