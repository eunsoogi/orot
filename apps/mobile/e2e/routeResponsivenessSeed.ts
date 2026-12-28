import { deviceLocalDateKey, newMealFromPhotos } from '@orot/domain';
import {
  createRecordRepository,
  insertMeal,
  type SqlDatabase,
} from '@orot/storage';
import { seedHistoricalMemory } from './historicalMemorySeed';
import { seedPopulatedOverview } from './populatedOverviewSeed';

const mealId = 'synthetic-responsiveness-meal';

/** Give each of the six screens one real saved row, once per installation.
 * A relaunch keeps the first seed so every compared launch reads the same data. */
export async function seedRouteResponsiveness(
  database: SqlDatabase,
  now: Date,
  timeZone: string,
): Promise<void> {
  await database.execute(
    'CREATE TABLE IF NOT EXISTS route_responsiveness_fixture (seeded INTEGER NOT NULL)',
  );
  const { rows } = await database.execute(
    'SELECT seeded FROM route_responsiveness_fixture',
  );
  if (rows.length) return;
  // This also saves the upcoming visit that Schedule and Overview display.
  await seedPopulatedOverview(
    database,
    now,
    deviceLocalDateKey(now, { padYear: true }),
    timeZone,
  );
  await seedHistoricalMemory(database);
  await createRecordRepository(database).put('source_record', {
    id: 'synthetic-responsiveness-source',
    sourceKind: 'medical_document',
    ingestedAt: now.toISOString(),
    title: 'Synthetic document',
    provenance: { origin: 'imported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
  });
  const photo = {
    id: '00000000-0000-4000-8000-000000000001',
    mealId,
    order: 0,
    capturedAt: now.toISOString(),
    utcOffsetMinutes: -now.getTimezoneOffset(),
    timeSource: 'exif' as const,
    contentHash: `sha256:${'b'.repeat(64)}`,
    assetLocalId: null,
    width: 2048,
    height: 1536,
  };
  await insertMeal(
    database,
    newMealFromPhotos(mealId, [photo], now.toISOString()),
    [photo],
  );
  await database.execute('INSERT INTO route_responsiveness_fixture VALUES (1)');
}
