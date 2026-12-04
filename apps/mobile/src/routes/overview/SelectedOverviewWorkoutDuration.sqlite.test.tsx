import { render, screen } from '@testing-library/react-native';
import type { SqlExecutor } from '@orot/storage';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import {
  acquireIndependentReadEpoch,
  guardedNativeDatabase,
} from '../../storage/protectedReadEpoch';
import { readIndependentOverviewSnapshot } from './independentOverviewSnapshot';
import { formatOverviewMetricValue } from './metricFormatting';
import { saveOverviewMetricSelection } from './metricSelection';
import { OverviewMetricCard } from './OverviewMetricCard';
import { readSelectedOverviewProjection } from './selectedOverviewSnapshot';
import { readSelectedOverviewWorkoutDuration } from './selectedOverviewWorkoutDuration';
import { readSelectedOverviewWorkoutDurationEvidence } from './selectedOverviewWorkoutDurationEvidence';
import {
  now,
  readonlyOpen,
  seed,
} from './testSupport/overviewReadOnlySnapshotFixture';

async function setup() {
  const fixture = openOpSqliteFileQueue();
  await fixture.database.execute('PRAGMA journal_mode=WAL');
  const repo = await seed(fixture.database);
  // Two sources contribute to the same latest local day.
  // A future sample is inside the calendar date but outside the current cutoff.
  const observations = [
    ['watch-1', '2026-01-13T12:00:00Z', 'Watch', 40],
    ['watch-2', '2026-01-14T12:00:00Z', 'Watch', 48],
    ['watch-3', '2026-01-15T08:00:00Z', 'Watch', 49],
    ['trainer-1', '2026-01-15T09:00:00Z', 'Trainer', 34],
    ['trainer-2', '2026-01-15T10:00:00Z', 'Trainer', 25.6],
    ['future', '2026-01-15T13:00:00Z', 'Future', 77],
  ] as const;
  for (const [id, timestamp, sourceName, amount] of observations) {
    const row = healthObservation(id, 'workout_duration', timestamp);
    await repo.put('health_observation', {
      ...row,
      provenance: {
        ...row.provenance,
        source: {
          system: 'healthkit',
          sourceIdentifier: 'com.example.' + sourceName.toLowerCase(),
          sourceName,
        },
      },
      value: { kind: 'quantity', amount, unit: 'min' },
    });
  }
  return { fixture, repo };
}

test('matches the selected card aggregate and formatting without disclosing siblings or previous days', async () => {
  const { fixture, repo } = await setup();
  try {
    const signal = new AbortController().signal;
    const execute = jest.fn(fixture.database.execute.bind(fixture.database));
    const declined = await readSelectedOverviewWorkoutDuration(
      { execute },
      now,
      signal,
    );
    expect(declined).toBeUndefined();
    expect(execute).toHaveBeenCalledTimes(1); // Default does not select Workouts.
    await saveOverviewMetricSelection(repo, ['workouts', 'heartRate']);
    const received = jest.fn();
    const actual = await readIndependentOverviewSnapshot(
      () => readonlyOpen(fixture.filename, () => {}),
      () => true,
      async () => true,
      async tx => ({
        fact: await readSelectedOverviewWorkoutDuration(tx, now, signal),
        chart: (await readSelectedOverviewProjection(tx, now)).chart.metrics
          .workouts,
      }),
      received,
    );
    expect(actual).toBe('published');
    const { fact, chart } = received.mock.calls[0]![0];
    expect(chart).toMatchObject({
      source: 'Trainer, Watch',
      latest: { date: '2026-01-15', value: 108.6 },
    });
    expect(fact).toEqual({
      metric: 'workout_duration',
      statistic: 'all_sources_daily_sum',
      date: '2026-01-15',
      unit: 'min',
      value: 109,
    });
    await render(<OverviewMetricCard metric={chart} width="100%" />);
    expect(
      screen.getByTestId('overview-metric-summary-workouts').props
        .accessibilityLabel,
    ).toContain(formatOverviewMetricValue('workouts', fact.value, fact.unit));
    await saveOverviewMetricSelection(repo, ['sleep', 'heartRate']);
    expect(
      await readSelectedOverviewWorkoutDuration(fixture.database, now, signal),
    ).toBeUndefined();
  } finally {
    await fixture.close();
  }
});

test.each(['lock', 'deletion', 'replacement'] as const)(
  'does not publish the independently read card after %s',
  async retired => {
    const { fixture, repo } = await setup();
    await saveOverviewMetricSelection(repo, ['workouts', 'sleep']);
    const writer = guardedNativeDatabase(fixture.database);
    const epoch = acquireIndependentReadEpoch(writer);
    const publish = jest.fn();
    const close = jest.fn();
    const signal = new AbortController().signal;
    let owner = true;
    let observedFact: Awaited<
      ReturnType<typeof readSelectedOverviewWorkoutDurationEvidence>
    >;
    const project = async (tx: SqlExecutor) => {
      observedFact = await readSelectedOverviewWorkoutDurationEvidence(
        tx,
        now,
        signal,
      );
      return observedFact;
    };
    let deletion: Promise<unknown> | undefined;
    try {
      const result = await readIndependentOverviewSnapshot(
        () =>
          readonlyOpen(fixture.filename, () => {
            close();
            // A deletion that retires the route's owner before publication.
            if (retired === 'deletion')
              deletion = writer.execute(
                'DELETE FROM health_observations WHERE id = ?',
                ['trainer-2'],
              );
          }),
        () => owner && epoch?.current() === true,
        async () => {
          if (retired === 'replacement') owner = false;
          return retired !== 'lock';
        },
        project,
        publish,
      );
      expect(observedFact?.fact.value).toBe(109);
      expect(result).toBe('discarded');
      expect(close).toHaveBeenCalledTimes(1);
      expect(publish).not.toHaveBeenCalled();
      await deletion;
    } finally {
      epoch?.dispose();
      await fixture.close();
    }
  },
);

test('a retained day proof includes every cross-source contributor, not just matching result bytes', async () => {
  const { fixture, repo } = await setup();
  const signal = new AbortController().signal;
  const read = async () => {
    const publish = jest.fn();
    expect(
      await readIndependentOverviewSnapshot(
        () => readonlyOpen(fixture.filename, () => {}),
        () => true,
        async () => true,
        tx => readSelectedOverviewWorkoutDurationEvidence(tx, now, signal),
        publish,
      ),
    ).toBe('published');
    return publish.mock.calls[0]![0] as Awaited<
      ReturnType<typeof readSelectedOverviewWorkoutDurationEvidence>
    >;
  };
  try {
    await saveOverviewMetricSelection(repo, ['workouts', 'sleep']);
    const original = await read();
    const exact = original?.dependencies.map(item => item.record.id);
    expect(exact).toEqual(['trainer-2', 'trainer-1', 'watch-3']);
    expect(original?.fact.value).toBe(109);

    // Replace one contributor with an equal-valued row at the same instant.
    // The visible widget fact is unchanged, but the original cohort is not.
    const prior = original!.dependencies[1]!.record;
    await fixture.database.execute(
      'DELETE FROM health_observations WHERE id = ?',
      [prior.id],
    );
    await repo.put('health_observation', {
      ...prior,
      id: 'trainer-replacement',
    });
    const after = await read();
    expect(after?.fact).toEqual(original?.fact);
    expect(after?.selectionWitness).toBe(original?.selectionWitness);
    expect(after?.dependencies.map(item => item.record.id)).toEqual([
      'trainer-2',
      'trainer-replacement',
      'watch-3',
    ]);
    await saveOverviewMetricSelection(repo, ['workouts', 'heartRate']);
    const changedSelection = await read();
    expect(changedSelection?.fact).toEqual(after?.fact);
    expect(changedSelection?.selectionWitness).not.toBe(
      after?.selectionWitness,
    );
    await saveOverviewMetricSelection(repo, ['sleep', 'heartRate']);
    expect(await read()).toBeUndefined();
  } finally {
    await fixture.close();
  }
});

test('an oversized winning day fails closed instead of retaining a sample subset', async () => {
  const { fixture, repo } = await setup();
  try {
    await saveOverviewMetricSelection(repo, ['workouts', 'sleep']);
    const sample = healthObservation(
      'unused',
      'workout_duration',
      '2026-01-15T11:00:00Z',
    );
    for (let i = 0; i < 129; i++)
      await repo.put('health_observation', {
        ...sample,
        id: 'overflow-' + i,
        value: { kind: 'quantity', amount: 1, unit: 'min' },
      });
    const result = jest.fn();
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
        result,
      ),
    ).toBe('published');
    expect(result).toHaveBeenCalledWith(undefined);
  } finally {
    await fixture.close();
  }
});
