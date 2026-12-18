import '../../../test-support/mocks/ownedMemoryDatabase';
import { AppState } from 'react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import {
  healthMetricSourceScope,
  observeHealthMetricSources,
} from '../observeHealthMetricSources';
import {
  bindRecordsObservationImportOwner,
  recordsChartImportScope,
} from '../recordsObservationCommits';
import {
  commitRecordsSamples,
  observation,
} from '../testSupport/recordsObservedCommitFixture';

const native = mockNativeModulePerTest('ConversationExecutionModule');
const window = {
  fromInclusive: '2026-11-01T00:00:00.000Z',
  toInclusive: '2026-11-30T23:59:59.999Z',
};
const before = { id: 'settled', at: '2026-11-01T10:00:00.000Z', bpm: 72 };
const outside = { id: 'outside', at: '2026-10-31T10:00:00.000Z', bpm: 74 };
const addition = { id: 'new', at: '2026-11-02T10:00:00.000Z', bpm: 96 };

test.each([
  ['heartRate', 'heart_rate'],
  ['restingHeartRate', 'resting_heart_rate'],
  ['walkingHeartRateAverage', 'walking_heart_rate_average'],
] as const)(
  '%s publishes committed in-month points even if the same page removes another month',
  async (feature, category) => {
    const priorPhase = AppState.currentState;
    AppState.currentState = 'active';
    const { database, close } = openSqliteTestDatabase(':memory:');
    try {
      await runMigrations(database);
      const repo = createRecordRepository(database);
      bindRecordsObservationImportOwner(repo, database, () => true);
      native({ addListener() {}, removeListeners() {} });
      await repo.put('health_observation', observation(feature, before));
      const out = observation(feature, outside);
      await repo.put('health_observation', out);
      const scope = recordsChartImportScope(category, window);
      expect(scope.bindRepository(repo)).toBe(true);
      const refresh = jest.fn(() => {
        expect(scope.take()?.current()).toBe(true);
      });
      const remove = jest.fn((read = true) => {
        if (read) refresh();
      });
      const stop = observeHealthMetricSources({
        clear: jest.fn(),
        remove,
        affects: healthMetricSourceScope(category, window),
        withdraw: scope.withdraw,
        discard: scope.discard,
        committed: () => scope.subscribe(refresh),
      });
      try {
        await commitRecordsSamples(
          repo,
          feature,
          [addition],
          new Set([out.id]),
        );
        expect(await repo.get('health_observation', out.id)).toBeNull();
        expect(remove).not.toHaveBeenCalled();
        expect(refresh).toHaveBeenCalledTimes(1);
        const projection = await repo.listHealthObservationMonthChart(
          category,
          window,
        );
        expect(
          projection.kind === 'quantity' &&
            projection.rows.map(row => row.mean),
        ).toEqual([72, 96]);

        const inMonth = observation(feature, before);
        const next = {
          id: 'replacement',
          at: '2026-11-03T10:00:00.000Z',
          bpm: 97,
        };
        await commitRecordsSamples(
          repo,
          feature,
          [next],
          new Set([inMonth.id]),
        );
        expect(await repo.get('health_observation', inMonth.id)).toBeNull();
        expect(remove).toHaveBeenCalledTimes(1);
        expect(refresh).toHaveBeenCalledTimes(2);
        const after = await repo.listHealthObservationMonthChart(
          category,
          window,
        );
        expect(
          after.kind === 'quantity' && after.rows.map(row => row.mean),
        ).toEqual([96, 97]);
      } finally {
        stop();
      }
    } finally {
      close();
      AppState.currentState = priorPhase;
    }
  },
);
