import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { NativeModules } from 'react-native';
import {
  prepareOverviewStepChangeFact,
  restoreOverviewStepChangeFact,
} from '../../aiFeatures/integration/overviewStepChangeFact';
import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { saveOverviewMetricSelection } from './metricSelection';
import { readSelectedOverviewProjection } from './selectedOverviewSnapshot';
import { readSelectedOverviewStepChange } from './selectedOverviewStepChange';

test('reads only the selected comparison of complete Overview days from the canonical SQLite snapshot', async () => {
  const originalFingerprint = NativeModules.OrotConsentFingerprint;
  NativeModules.OrotConsentFingerprint = {
    sha256: async (value: string) =>
      require('node:crypto').createHash('sha256').update(value).digest('hex'),
  };
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await prepareBorrowedDatabase(database);
    await ensureHealthContextGeneration(database);
    const repository = createRecordRepository(database);
    const now = new Date(2035, 0, 21, 17);
    const signal = new AbortController().signal;
    const read = () => readSelectedOverviewStepChange(database, now, signal);
    const put = async (
      id: string,
      day: number,
      amount: number,
      tracker = 'a',
    ) => {
      const at = new Date(2035, 0, day, 12).toISOString();
      await repository.put('health_observation', {
        id,
        effectiveAt: at,
        recordedAt: at,
        ingestedAt: at,
        observationKind: 'measurement',
        concept: 'step_count',
        value: { kind: 'quantity', amount, unit: 'count' },
        reviewState: { status: 'unreviewed' },
        provenance: {
          origin: 'imported',
          sourceRecordIds: [],
          source: {
            system: 'healthkit',
            sourceIdentifier: tracker,
            sourceName: tracker,
          },
        },
      });
    };
    await put('p1', 9, 100);
    await put('p2', 10, 102);
    await put('p3', 11, 102);
    await put('r1', 17, 101);
    await put('r2', 18, 102);
    await put('r3', 19, 102);
    await put('partial', 21, 9000);
    await put('different-tracker', 18, 9999, 'b');
    expect(await read()).toBeUndefined();
    await saveOverviewMetricSelection(repository, ['steps', 'sleep']);
    const result = await read();
    const screen = await readSelectedOverviewProjection(database, now);
    expect(result?.source.metric.comparison).toEqual(
      screen.chart.metrics.steps?.comparison,
    );
    expect(result?.fact).toEqual({
      metric: 'steps',
      statistic: 'selected_sensor_recorded_day_mean',
      previous: {
        from: '2035-01-07',
        through: '2035-01-13',
        recordedDays: 3,
        totalDays: 7,
        mean: 101,
      },
      recent: {
        from: '2035-01-14',
        through: '2035-01-20',
        recordedDays: 3,
        totalDays: 7,
        mean: 102,
      },
      direction: 'similar',
      magnitude: 0,
    });
    let active = true;
    const sourceRead = jest.fn((asOf: Date, demand: AbortSignal) =>
      readSelectedOverviewStepChange(database, asOf, demand),
    );
    const input = {
      read: sourceRead,
      signal,
      now: () => now.getTime(),
      owner: {
        current: () => active,
        protectedDataAvailable: async () => active,
      },
    };
    const admitted = await prepareOverviewStepChangeFact({
      ...input,
      asOf: now,
    });
    if (!admitted) throw new Error('Missing owned comparison.');
    expect(admitted.observations.map(row => row.record.id)).toEqual([
      'p1',
      'p2',
      'p3',
      'r1',
      'r2',
      'r3',
    ]);
    expect(
      (await restoreOverviewStepChangeFact(admitted.retained, input))?.fact,
    ).toEqual(result?.fact);
    sourceRead.mockClear();
    expect(
      await restoreOverviewStepChangeFact(
        { ...admitted.retained, kind: 'overview_steps' },
        input,
      ),
    ).toBeUndefined();
    expect(
      await restoreOverviewStepChangeFact(
        { ...admitted.retained, version: 2 },
        input,
      ),
    ).toBeUndefined();
    active = false;
    expect(
      await restoreOverviewStepChangeFact(admitted.retained, input),
    ).toBeUndefined();
    expect(await admitted.revalidate(signal)).toBe(false);
    expect(sourceRead).not.toHaveBeenCalled();
    active = true;
    expect(await admitted.revalidate(signal)).toBe(false);
    await put('partial', 21, 8888);
    expect(
      (await restoreOverviewStepChangeFact(admitted.retained, input))?.fact,
    ).toEqual(result?.fact);
    await saveOverviewMetricSelection(repository, ['sleep', 'steps']);
    expect(
      await restoreOverviewStepChangeFact(admitted.retained, input),
    ).toBeUndefined();
    const replacement = await prepareOverviewStepChangeFact({
      ...input,
      asOf: now,
    });
    if (!replacement)
      throw new Error('Missing comparison for fresh selected role.');
    await repository.delete('health_observation', 'p1');
    expect(
      await restoreOverviewStepChangeFact(replacement.retained, input),
    ).toBeUndefined();

    await repository.delete('health_observation', 'p2');
    await repository.delete('health_observation', 'p3');
    expect(await read()).toBeUndefined();
    const abort = new AbortController();
    abort.abort();
    expect(
      await readSelectedOverviewStepChange(database, now, abort.signal),
    ).toBeUndefined();
  } finally {
    close();
    NativeModules.OrotConsentFingerprint = originalFingerprint;
  }
});
