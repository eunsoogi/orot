import { withMigratedConnection } from '../../../test-support/withMigratedDatabase';
import { createRecordRepository } from '@orot/storage';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { loadOverviewMetrics } from './metricLoader';

/**
 * The Overview groups workouts by the device's local calendar day, so the
 * fixture is written in local wall-clock time for January 2026. Building the
 * instants from local fields keeps every sample on the same local day in any
 * host time zone, instead of assuming that the Jest process runs in UTC.
 */
function localJanuaryInstant(day: number, hour: number) {
  return new Date(2026, 0, day, hour).toISOString();
}

test('the Workout card totals distinct categories and app sources by local day', async () => {
  await withMigratedConnection(openOpSqliteFileQueue(), async fixture => {
    const repo = createRecordRepository(fixture.database);
    const entries = [
      [
        'watch-1',
        localJanuaryInstant(12, 12),
        'com.example.watch',
        'Watch',
        40,
      ],
      [
        'watch-2',
        localJanuaryInstant(13, 12),
        'com.example.watch',
        'Watch',
        48,
      ],
      [
        'watch-3',
        localJanuaryInstant(14, 12),
        'com.example.watch',
        'Watch',
        49,
      ],
      [
        'partner',
        localJanuaryInstant(14, 17),
        'com.example.training',
        'Training',
        34,
      ],
    ] as const;
    for (const [id, at, sourceIdentifier, sourceName, amount] of entries) {
      const sample = healthObservation(id, 'workout_duration', at);
      await repo.put('health_observation', {
        ...sample,
        workout:
          sourceName === 'Watch'
            ? { activityType: 37, activityName: 'running' }
            : { activityType: 13, activityName: 'cycling' },
        provenance: {
          ...sample.provenance,
          source: { system: 'healthkit', sourceIdentifier, sourceName },
        },
        value: { kind: 'quantity', amount, unit: 'min' },
      });
    }

    const { metrics } = await loadOverviewMetrics(
      fixture.database,
      new Date(localJanuaryInstant(15, 12)),
    );
    expect(metrics.workouts).toMatchObject({
      source: 'Training, Watch',
      measuredAt: localJanuaryInstant(14, 17),
      latest: { date: '2026-01-14', value: 83 },
    });
    expect(
      metrics.workouts?.days.find(day => day.date === '2026-01-14'),
    ).toMatchObject({ value: 83 });
  });
});
