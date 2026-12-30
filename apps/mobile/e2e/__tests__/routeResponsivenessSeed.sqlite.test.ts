import { createRecordRepository, readMealDay } from '@orot/storage';
import { deviceLocalDateKey } from '@orot/domain';
import { withMigratedDatabase } from '../../test-support/withMigratedDatabase';
import { readSavedLocalMemoryDatabase } from '../../src/memory/savedLocalMemories';
import { readCommittedRecentSourcePage } from '../../src/storage/committedRecentSourcePage';
import { readStoredWorkoutAnswer } from '../../src/routes/overview/overviewWorkoutAnswer';
import { seedEveryWidget } from '../everyWidgetSeed';
import { seedRouteResponsiveness } from '../routeResponsivenessSeed';
import {
  writeSyntheticWorkoutPage,
  writerPageSize,
} from '../routeResponsivenessWriter';

const now = new Date('2026-12-22T03:00:00.000Z');

test('gives every measured screen saved content once and keeps it through writer pages', () =>
  withMigratedDatabase(async ({ database }) => {
    await seedRouteResponsiveness(database, now, 'UTC');
    const records = createRecordRepository(database);
    const day = deviceLocalDateKey(now);
    const screens = async () => ({
      appointments: (await records.list('appointment')).filter(
        ({ effectiveAt }) => Date.parse(effectiveAt!) > now.getTime(),
      ).length,
      sources: (
        await readCommittedRecentSourcePage(
          database,
          undefined,
          new AbortController().signal,
        )
      ).length,
      memories: (await readSavedLocalMemoryDatabase(database, () => true))
        .length,
      meals: (await readMealDay(database, day, day, day)).meals.length,
    });
    const seeded = await screens();
    expect(seeded).toEqual({
      appointments: 1,
      sources: expect.any(Number),
      memories: expect.any(Number),
      meals: 1,
    });
    expect(seeded.sources).toBeGreaterThan(0);
    expect(seeded.memories).toBeGreaterThan(0);

    // A relaunch must neither replace the first seed nor fail on it.
    await seedRouteResponsiveness(database, new Date(), 'UTC');
    expect(await screens()).toEqual(seeded);

    const workouts = async () =>
      (await records.list('health_observation')).filter(
        ({ concept }) => concept === 'workout_duration',
      ).length;
    const before = await workouts();
    for (let page = 1; page <= 2; page++) {
      const stages: string[] = [];
      await writeSyntheticWorkoutPage(records, stage => stages.push(stage));
      expect(stages).toEqual(['started', 'queried', 'settled']);
      expect(await workouts()).toBe(before + page * writerPageSize);
    }
    expect(await screens()).toEqual(seeded);
  }));

test('stores the page with every widget and its workout answer again for each start', () =>
  withMigratedDatabase(async ({ database }) => {
    const start = new Date();
    await seedRouteResponsiveness(database, start, 'UTC');
    for (let launch = 0; launch < 2; launch++) {
      await seedEveryWidget(database);
      expect(await readStoredWorkoutAnswer(database, new Date())).toMatchObject(
        { bpm: 128 },
      );
    }
  }));

test('reports a rejected page as the closed failed stage', async () => {
  const stages: string[] = [];
  const rejected = {
    getSyncCheckpoint: () => Promise.reject(new Error('private detail')),
  };
  await writeSyntheticWorkoutPage(rejected as never, stage =>
    stages.push(stage),
  );
  expect(stages).toEqual(['started', 'failed']);
});
