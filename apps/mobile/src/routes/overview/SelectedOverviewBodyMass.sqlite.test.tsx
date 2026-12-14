import { render, screen } from '@testing-library/react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { buildHealthRecordsMonthChart } from '../../healthkit/healthRecordsMonthChart';
import { OverviewMetricCard } from './OverviewMetricCard';
import { saveOverviewMetricSelection } from './metricSelection';
import { readSelectedOverviewBodyMass } from './selectedOverviewBodyMass';
import { readSelectedOverviewProjection } from './selectedOverviewSnapshot';

jest.mock('../../ui/charts', () => ({ ChartPlot: () => null }));

test('one original selected body mass observation reproduces the mounted headline even with source and latest ties', async () => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(database);
    await ensureHealthContextGeneration(database);
    const repository = createRecordRepository(database);
    const now = new Date(2035, 0, 21, 18);
    const signal = new AbortController().signal;
    const put = async (
      id: string,
      tracker: string,
      day: number,
      amount: number,
      concept = 'body_mass',
    ) => {
      const at = new Date(2035, 0, day, 12).toISOString();
      await repository.put('health_observation', {
        id,
        effectiveAt: at,
        recordedAt: at,
        ingestedAt: at,
        observationKind: 'measurement',
        concept,
        value: { kind: 'quantity', amount, unit: 'kg' },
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
    await put('z-tied', 'private-chosen-tracker', 20, 71);
    await put('a-exact', 'private-chosen-tracker', 20, 70.25, 'weight');
    await put('newer-other', 'private-other-tracker', 21, 999);
    const read = async () => {
      let output: Awaited<ReturnType<typeof readSelectedOverviewBodyMass>>;
      await database.transaction(async tx => {
        output = await readSelectedOverviewBodyMass(tx, now, signal);
      });
      return output;
    };
    await saveOverviewMetricSelection(repository, ['steps', 'sleep']);
    expect(await read()).toBeUndefined();
    await saveOverviewMetricSelection(repository, ['bodyMass', 'sleep']);
    const original = await read();
    expect(original?.fact).toEqual({
      metric: 'body_mass',
      statistic: 'selected_sensor_latest_daily_measurement',
      date: '2035-01-21',
      unit: 'kg',
      value: 999,
    });
    expect(original?.sourceObservation.id).toBe('newer-other');
    expect(JSON.stringify(original?.fact)).not.toContain('private-');
    const visible = (await readSelectedOverviewProjection(database, now)).chart
      .metrics.bodyMass;
    if (!visible)
      throw new Error('The stock chart did not select the configured metric.');
    await render(<OverviewMetricCard metric={visible} width={320} />);
    expect(
      screen.getByTestId('overview-metric-summary-bodyMass').props
        .accessibilityLabel,
    ).toContain('999 kg');
    await repository.delete('health_observation', 'newer-other');
    expect((await read())?.sourceObservation.id).toBe('a-exact');
    expect((await read())?.fact.value).toBe(70.3);
    await repository.delete('health_observation', 'a-exact');
    expect((await read())?.sourceObservation.id).toBe('z-tied');
    expect((await read())?.selectionWitness).toBe(original?.selectionWitness);
    const stopped = new AbortController();
    stopped.abort();
    expect(
      await readSelectedOverviewBodyMass(database, now, stopped.signal),
    ).toBeUndefined();
  } finally {
    close();
  }
});

test('Records and the overview select the same actual body-mass reading on sensor and time ties', async () => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(database);
    await ensureHealthContextGeneration(database);
    const repository = createRecordRepository(database);
    const now = new Date(2035, 0, 21, 18);
    const at = new Date(2035, 0, 21, 12).toISOString();
    const window = {
      fromInclusive: new Date(2035, 0, 1).toISOString(),
      toInclusive: now.toISOString(),
    };
    const put = async (
      id: string,
      tracker: string,
      productType: string,
      amount: number,
      concept = 'body_mass',
      unit = 'kg',
    ) => {
      await repository.put('health_observation', {
        id,
        effectiveAt: at,
        recordedAt: at,
        ingestedAt: at,
        observationKind: 'measurement',
        concept,
        value: { kind: 'quantity', amount, unit },
        reviewState: { status: 'unreviewed' },
        provenance: {
          origin: 'imported',
          sourceRecordIds: [],
          source: {
            system: 'healthkit',
            sourceIdentifier: tracker,
            productType,
          },
        },
      });
    };
    // Display labels sort in exactly the opposite order to sensor identities.
    await put('other-row', 'z-synthetic-scale', 'A Scale', 99);
    await put('z-same-source', 'a-synthetic-scale', 'Z Scale', 81);
    await put('a-same-source', 'a-synthetic-scale', 'Z Scale', 72.5, 'weight');
    await put(
      'incompatible-unit',
      'a-synthetic-scale',
      'Z Scale',
      154,
      'body_mass',
      'lb',
    );
    await saveOverviewMetricSelection(repository, ['bodyMass', 'sleep']);

    const overview = (await readSelectedOverviewProjection(database, now)).chart
      .metrics.bodyMass;
    const records = await repository.listHealthObservationMonthChart(
      'body_mass',
      window,
    );
    const chart = buildHealthRecordsMonthChart('body_mass', window, records);
    const kg = chart.data.series.find(series => series.unit === 'kg')
      ?.points[0];
    expect(overview?.latest.value).toBe(72.5);
    expect(kg).toMatchObject({
      value: overview?.latest.value,
      source: expect.stringContaining('Z Scale'),
      range: { minimum: 72.5, maximum: 72.5, samples: 1 },
    });
    expect(JSON.stringify(chart)).not.toContain('synthetic-scale');
    expect(
      chart.data.series.find(series => series.unit === 'lb')?.points[0]?.value,
    ).toBe(154);
    const originals = await database.execute(
      'SELECT COUNT(*) AS count FROM health_observations',
    );
    expect(originals.rows[0]?.count).toBe(4);
  } finally {
    close();
  }
});
