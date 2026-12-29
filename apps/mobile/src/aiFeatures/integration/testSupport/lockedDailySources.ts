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
import {
  dailyMealRevision,
  dailyReportMealNutrition,
} from '../dailyReportMealNutrition';
import { createAiFeatureServices } from '../featureServices';
import { openLockedSourceDatabase } from './openLockedSourceDatabase';
import type { syntheticFileModel } from './selectedFileTurnModels';

const at = '2035-01-01T03:00:00.000Z';
const photoReply = `photo-reply:${'3'.repeat(32)}`;
type Model = ReturnType<typeof syntheticFileModel>;

/** How saved reports keep a meal: older ones without nutrition, and two formats
 * with it. With nutrition the report has two meals and states their total. */
export const dailyMealFormats = [
  'names only',
  'nutrition',
  'dated nutrition',
] as const;
export type DailyMealFormat = (typeof dailyMealFormats)[number];
export type DailyReportSeed = {
  readonly meals?: DailyMealFormat;
  /** The model that wrote the report. */
  readonly provider?: {
    readonly providerId: string;
    readonly modelId: string;
  };
};

async function seedMeals(
  database: Parameters<typeof insertMeal>[0],
  format: DailyMealFormat,
) {
  const meals = [
    ['lunch', 'c', at],
    ['dinner', 'd', '2035-01-01T09:00:00.000Z'],
  ] as const;
  for (const [id, digit, occurredAt] of format === 'names only'
    ? meals.slice(0, 1)
    : meals) {
    const pictures = [photo(id, 0, hash(digit))];
    const menuItems = [food({ name: `Synthetic ${id}` })];
    await insertMeal(
      database,
      { ...mealWith(id, pictures), occurredAt, menuItems },
      pictures,
    );
  }
  const { records } = await readMealPeriod(
    database,
    { fromInclusive: at, toExclusive: '2035-01-01T12:00:00.000Z', limit: 5 },
    true,
  );
  return {
    rows: records.map(meal => ({
      source: 'meal' as const,
      recordId: meal.id,
      revision: dailyMealRevision(
        mealModelFact(meal),
        meal.occurredAt,
        format === 'names only' ? undefined : meal.nutrition,
        format === 'dated nutrition' ? meal.localDates : undefined,
      ),
      occurrence: { startInclusive: meal.occurredAt },
      ingestedAt: at,
    })),
    total:
      format === 'names only'
        ? undefined
        : dailyReportMealNutrition(
            records.map(({ id, nutrition }) => ({
              id,
              localNutrition: nutrition,
            })),
          ),
  };
}

/** Two saved reports. One cites a record, a photo and a meal, and the other a
 * record and an event of the system calendar, which the calling test mocks. */
export async function seedLockedDailyReport(
  file: string,
  cites: 'photo and meal' | 'calendar',
  { meals = 'names only', provider }: DailyReportSeed = {},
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
    const eaten = await seedMeals(database, meals);
    const rows = [
      {
        source: 'conversation_image' as const,
        recordId: `${photoReply}#1`,
        revision: 'sent-jpeg-v1',
        occurrence: { startInclusive: at },
        ingestedAt: at,
      },
      ...eaten.rows,
    ];
    const { sourceSnapshot } = candidate.context;
    const context = {
      ...candidate.context,
      ...(provider && { provider }),
      sourceSnapshot: {
        ...sourceSnapshot,
        records: [...sourceSnapshot.records, ...rows],
      },
    };
    const report = {
      ...candidate.result.report,
      supportedContext: [
        ...(eaten.total ? [{ ...eaten.total, focus: 'takeaway' }] : []),
        ...rows.map(({ source, recordId }) => ({
          section: 'history',
          text:
            source === 'meal'
              ? `Synthetic ${recordId}`
              : 'Synthetic photo: saved observation',
          sourceReferences: [{ source, recordId }],
        })),
      ],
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
