import {
  createRecordRepository,
  runMigrations,
  type SqlDatabase,
} from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { syncHealthKitAutoSyncFeature } from '../../autoSyncFeature';
import {
  observeHealthSyncTiming,
  type HealthSyncTiming,
} from '../../syncTimingDiagnostic';
import {
  SLEEP_SAMPLE_CHECKPOINT_KEY,
  type SleepHealthKitClient,
} from '../importer';
import { page, sample } from '../testSupport/sleepImporterFixtures';

it('separates source wait and the SQLite commit for a complete first sleep page', async () => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  const timings: HealthSyncTiming[] = [];
  const stop = observeHealthSyncTiming(timing => timings.push(timing));
  let clock = 0;
  let wallClock = 100_000;
  const mockWallClock = jest
    .spyOn(Date, 'now')
    .mockImplementation(() => wallClock);
  const mockClock = jest
    .spyOn(performance, 'now')
    .mockImplementation(() => clock);
  try {
    await runMigrations(database);
    let lookups = 0;
    let presenceChecks = 0;
    let writes = 0;
    const observed: SqlDatabase = {
      execute: database.execute,
      async transaction(operation) {
        await database.transaction(transaction =>
          operation({
            ...transaction,
            execute(query, parameters) {
              if (
                /^SELECT .*FROM health_observations WHERE id =/is.test(
                  query.trim(),
                )
              ) {
                lookups += 1;
              }
              if (/^SELECT 1 FROM json_each/i.test(query.trim()))
                presenceChecks += 1;
              if (/^INSERT INTO health_observations/i.test(query.trim()))
                writes += 1;
              return transaction.execute(query, parameters);
            },
          }),
        );
        clock += 23;
      },
    };
    const repository = createRecordRepository(observed);
    const healthKit = {
      querySampleChanges: jest.fn(async ({ cursor }) => {
        clock += 7;
        // Simulate a clock correction between feature start and the terminal read.
        wallClock -= 50_000;
        if (cursor === null) {
          return page(
            Array.from({ length: 200 }, (_, i) => sample(`sleep-${i}`)),
            'anchor-200',
            [],
            true,
          );
        }
        expect(cursor).toBe('anchor-200');
        expect(
          await repository.getSyncCheckpoint(SLEEP_SAMPLE_CHECKPOINT_KEY),
        ).toMatchObject({ value: 'anchor-200' });
        return page([], 'anchor-200');
      }),
    } as SleepHealthKitClient;
    const now = () => '2026-10-05T10:00:00.000Z';
    await expect(
      syncHealthKitAutoSyncFeature(
        'sleep',
        now(),
        { repository, now, healthKit },
        { replayWorkouts: false, refreshDoseHistory: false },
      ),
    ).resolves.toBe(false);
    expect((await repository.list('health_observation')).length).toBe(200);
    expect(lookups).toBe(0);
    expect(presenceChecks).toBe(1);
    expect(writes).toBe(1);
    expect(timings).toEqual([
      {
        kind: 'feature',
        feature: 'sleep',
        durationMs: 37,
        pageReads: 2,
        sourceWaitMs: 14,
        storageCommitMs: 23,
      },
    ]);
  } finally {
    mockClock.mockRestore();
    mockWallClock.mockRestore();
    stop();
    close();
  }
});
