import { render, screen } from '@testing-library/react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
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
