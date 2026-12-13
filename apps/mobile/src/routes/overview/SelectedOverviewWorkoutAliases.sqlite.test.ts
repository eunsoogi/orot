import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { readIndependentOverviewSnapshot } from './independentOverviewSnapshot';
import { saveOverviewMetricSelection } from './metricSelection';
import { readSelectedOverviewWorkoutDurationEvidence } from './selectedOverviewWorkoutDurationEvidence';
import {
  now,
  readonlyOpen,
  seed,
} from './testSupport/overviewReadOnlySnapshotFixture';

test('the protected workout cohort removes only a proven alias, not a distinct overlapping session', async () => {
  const fixture = openOpSqliteFileQueue();
  try {
    await fixture.database.execute('PRAGMA journal_mode=WAL');
    const repo = await seed(fixture.database);
    const firstId = '00000000-0000-4000-8000-000000000077';
    const secondId = '00000000-0000-4000-8000-000000000088';
    const primary = 'healthkit:workouts:' + firstId;
    const distinct = 'healthkit:workouts:' + secondId;
    const row = healthObservation(
      primary,
      'workout_duration',
      '2026-01-15T08:00:00Z',
    );
    const canonical = {
      ...row,
      endedAt: '2026-01-15T09:00:00Z',
      workout: { activityName: 'running', activityType: 37 },
      provenance: {
        origin: 'imported' as const,
        sourceRecordIds: [firstId],
        source: {
          system: 'healthkit',
          sourceIdentifier: 'app.synthetic',
          sourceName: 'Synthetic',
        },
      },
      value: { kind: 'quantity' as const, amount: 20, unit: 'min' },
    };
    await repo.put('health_observation', canonical);
    await repo.put('health_observation', {
      ...canonical,
      id: 'legacy-workout-alias',
    });
    await repo.put('health_observation', {
      ...canonical,
      id: distinct,
      provenance: { ...canonical.provenance, sourceRecordIds: [secondId] },
    });
    await saveOverviewMetricSelection(repo, ['workouts', 'heartRate']);
    const publish = jest.fn();
    expect(
      await readIndependentOverviewSnapshot(
        () => readonlyOpen(fixture.filename, () => {}),
        () => true,
        async () => true,
        tx =>
          readSelectedOverviewWorkoutDurationEvidence(
            tx,
            now,
            new AbortController().signal,
          ),
        publish,
      ),
    ).toBe('published');
    const outcome = publish.mock.calls[0]![0] as Awaited<
      ReturnType<typeof readSelectedOverviewWorkoutDurationEvidence>
    >;
    expect(outcome?.fact.value).toBe(40);
    expect(outcome?.dependencies.map(item => item.record.id)).toEqual([
      primary,
      distinct,
    ]);
    expect(
      (await repo.list('health_observation')).map(item => item.id),
    ).toEqual(
      expect.arrayContaining([primary, distinct, 'legacy-workout-alias']),
    );
  } finally {
    await fixture.close();
  }
});
