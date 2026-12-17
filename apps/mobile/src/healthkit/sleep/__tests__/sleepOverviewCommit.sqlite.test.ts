import { createRecordRepository, runMigrations } from '@orot/storage';
import type { SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  captureOverviewSleepCommit,
  observeOverviewSleepCommits,
} from '../../../routes/overview/overviewSleepCommits';
import { SLEEP_SAMPLE_CHECKPOINT_KEY, syncHealthKitSleep } from '../importer';
import { page, sample } from '../testSupport/sleepImporterFixtures';

it('announces only actual asleep changes on the committed and still owned writer', async () => {
  const exact = openSqliteTestDatabase(':memory:');
  const unrelated = openSqliteTestDatabase(':memory:');
  let owner: SqlDatabase | undefined = exact.database;
  const announced = jest.fn();
  const foreign = jest.fn();
  const remove = observeOverviewSleepCommits(exact.database, announced);
  const stopForeign = observeOverviewSleepCommits(unrelated.database, foreign);
  const publish = captureOverviewSleepCommit(() => owner);
  const asleep = sample('actual');
  const awake = sample('not-relevant', { categoryValue: 0 });
  const interval = {
    start: Date.parse(asleep.startDate),
    end: Date.parse(asleep.endDate),
  };
  try {
    await runMigrations(exact.database);
    const repository = createRecordRepository(exact.database);
    const healthKit = { querySampleChanges: jest.fn() };
    const load = () =>
      syncHealthKitSleep({
        repository,
        healthKit,
        now: () => '2026-10-05T10:00:00.000Z',
        onOverviewCommit: publish,
      });
    healthKit.querySampleChanges.mockResolvedValueOnce(
      page([asleep, awake], 'first'),
    );
    await expect(load()).resolves.toMatchObject({ upserted: 2, deleted: 0 });
    expect(announced).toHaveBeenCalledTimes(1);
    expect(announced).toHaveBeenCalledWith([interval]);
    expect(
      await repository.getSyncCheckpoint(SLEEP_SAMPLE_CHECKPOINT_KEY),
    ).toMatchObject({ value: 'first' });
    healthKit.querySampleChanges.mockResolvedValueOnce(page([asleep], 'no-op'));
    await expect(load()).resolves.toMatchObject({ upserted: 0 });
    expect(announced).toHaveBeenCalledTimes(1);
    healthKit.querySampleChanges.mockImplementationOnce(async () => {
      owner = unrelated.database;
      return page([sample('retired')], 'retired');
    });
    await expect(load()).resolves.toMatchObject({ upserted: 1 });
    expect(announced).toHaveBeenCalledTimes(1);
    expect(foreign).not.toHaveBeenCalled();
  } finally {
    remove();
    stopForeign();
    exact.close();
    unrelated.close();
  }
});
