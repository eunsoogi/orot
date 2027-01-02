import { createRecordRepository } from '@orot/storage';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { observeColdOverviewForTest } from '../../appEntry/coldOverviewTrace';
import { completeCanonicalLocalStorageSetup } from '../../storage/canonicalLocalStorageSetup';
import { saveOverviewWidgetSelection } from './metricSelection';
import { readStoredOverview } from './selectedOverviewSnapshot';
import { seedOverviewComparisonMembership } from './testSupport/overviewComparisonMembershipFixture';

test('the start record tells the statement groups of the stored read apart', () =>
  withMigratedDatabase(async ({ database }) => {
    const repository = createRecordRepository(database);
    await completeCanonicalLocalStorageSetup(database, repository, () => true);
    const { now } = await seedOverviewComparisonMembership(database);
    await saveOverviewWidgetSelection(repository, [
      'sleep',
      'heartRate',
      'steps',
      'bloodPressure',
    ]);
    const write = jest.fn();
    const stop = observeColdOverviewForTest(write, () => performance.now());
    const traced = await readStoredOverview(database, now, true);
    stop();
    // Without a trace the read is the same.
    expect(await readStoredOverview(database, now, true)).toEqual(traced);

    const receipts = write.mock.calls.map(([receipt]) => receipt);
    const ended = receipts.filter(({ outcome }) => outcome !== 'started');
    expect([...new Set(ended.map(({ stage }) => stage))]).toEqual([
      'dailyTotals',
      'sleep',
      'sources',
      'heartRate',
      'bloodPressure',
      'clocks',
      'steps',
      'workoutAnswer',
      'besideCharts',
    ]);
    for (const receipt of ended) {
      expect(receipt).toEqual({
        lane: 'ordinary',
        stage: expect.any(String),
        outcome: 'completed',
        attempt: expect.any(Number),
        elapsedMs: expect.any(Number),
      });
      expect(
        receipts.filter(({ attempt }) => attempt === receipt.attempt),
      ).toHaveLength(2);
    }
  }));
