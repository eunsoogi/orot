import { render, screen } from '@testing-library/react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { OverviewMetricCard } from './OverviewMetricCard';
import { saveOverviewMetricSelection } from './metricSelection';
import { readSelectedOverviewSleepEpisode } from './selectedOverviewSleepEpisode';
import { readSelectedOverviewProjection } from './selectedOverviewSnapshot';

jest.mock('../../ui/charts', () => ({ ChartPlot: () => null }));

test('one exact selected overnight episode reproduces the mounted headline without substituting another tracker or history', async () => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(database);
    await ensureHealthContextGeneration(database);
    const repository = createRecordRepository(database);
    const now = new Date(2035, 0, 21, 12);
    const signal = new AbortController().signal;
    const put = async (
      id: string,
      tracker: string,
      stage: string,
      start: Date,
      end: Date,
    ) => {
      const at = start.toISOString();
      await repository.put('health_observation', {
        id,
        effectiveAt: at,
        recordedAt: at,
        ingestedAt: at,
        endedAt: end.toISOString(),
        observationKind: 'measurement',
        concept: 'HKCategoryTypeIdentifierSleepAnalysis',
        value: { kind: 'text', text: stage },
        reviewState: { status: 'unreviewed' },
        provenance: {
          origin: 'imported',
          sourceRecordIds: [],
          source: {
            system: 'healthkit',
            ...(tracker
              ? { sourceIdentifier: tracker, sourceName: tracker }
              : {}),
          },
        },
      });
    };
    const day = (hour: number) =>
      new Date(new Date(2035, 0, 21).getTime() + hour * 3_600_000);
    await put('stage-core', 'private-watch', 'asleepCore', day(-2), day(2));
    await put('admitted-gap', 'private-ring', 'asleepDeep', day(2), day(3));
    await put('stage-rem', 'private-watch', 'asleepREM', day(3.5), day(5.5));
    await put('stage-awake', 'private-watch', 'awake', day(3), day(3.5));
    await put('wrong-device', 'private-other', 'asleepDeep', day(2), day(5));
    await put(
      'earlier-episode',
      'private-watch',
      'asleepDeep',
      day(-12),
      day(-10),
    );
    const read = async () => {
      let result: Awaited<ReturnType<typeof readSelectedOverviewSleepEpisode>>;
      await database.transaction(async tx => {
        result = await readSelectedOverviewSleepEpisode(tx, now, signal);
      });
      return result;
    };
    // A fresh install already displays Sleep using the same authoritative default.
    const projected = await readSelectedOverviewProjection(database, now);
    expect(projected.selection).toContain('sleep');
    const tile = projected.chart.metrics.sleep;
    if (!tile) throw new Error('Expected the default Sleep widget.');
    await render(<OverviewMetricCard metric={tile} width={320} />);
    expect(
      screen.getByTestId('overview-metric-summary-sleep').props
        .accessibilityLabel,
    ).toContain('7시간 0분');
    const defaultEpisode = await read();
    expect(defaultEpisode).toMatchObject({
      selectionWitness: null,
      fact: { displayedDate: '2035-01-21', asleepMinutes: 420 },
    });

    await saveOverviewMetricSelection(repository, ['steps', 'bodyMass']);
    expect(await read()).toBeUndefined();
    await saveOverviewMetricSelection(repository, ['sleep', 'steps']);
    const value = await read();
    expect(value?.fact).toEqual({
      metric: 'sleep',
      statistic: 'overview_latest_observed_episode',
      displayedDate: '2035-01-21',
      asleepMinutes: 420,
      stagesShown: true,
    });
    expect(value?.dependencies.map(dep => dep.record.id)).toEqual([
      'admitted-gap',
      'stage-awake',
      'stage-core',
      'stage-rem',
    ]);
    expect(JSON.stringify(value?.fact)).not.toMatch(
      /private-|stage-core|T00:/u,
    );
    expect(value?.fact).toEqual(defaultEpisode?.fact);
    await repository.delete('health_observation', 'admitted-gap');
    expect((await read())?.fact).toMatchObject({
      statistic: 'selected_sensor_latest_observed_episode',
      asleepMinutes: 360,
    });
    // A newer source-less record may feed the daily summary but cannot be used
    // as that exact latest episode or fall back to one from earlier.
    await put('no-exact-device', '', 'asleepCore', day(7), day(8));
    expect(
      (await readSelectedOverviewProjection(database, now)).chart.metrics.sleep
        ?.sleepEpisode,
    ).toBeUndefined();
    expect(await read()).toBeUndefined();
  } finally {
    close();
  }
});
