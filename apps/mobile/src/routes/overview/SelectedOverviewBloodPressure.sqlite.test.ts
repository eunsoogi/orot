import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import {
  metricSelectionKey,
  saveOverviewMetricSelection,
} from './metricSelection';
import { readSelectedOverviewProjection } from './selectedOverviewSnapshot';

jest.mock('../../ui/charts', () => ({ ChartPlot: () => null }));

// Synthetic records only; no real health data.
async function setup() {
  const { database, close } = openSqliteTestDatabase(':memory:');
  await runMigrations(database);
  await ensureHealthContextGeneration(database);
  const repository = createRecordRepository(database);
  const put = (
    id: string,
    component: 'systolic' | 'diastolic',
    at: Date,
    amount: number,
    correlation?: string,
    extra: { unit?: string; observationKind?: 'measurement' | 'other' } = {},
  ) =>
    repository.put('health_observation', {
      id,
      effectiveAt: at.toISOString(),
      recordedAt: at.toISOString(),
      ingestedAt: at.toISOString(),
      observationKind: extra.observationKind ?? 'measurement',
      concept: 'blood pressure ' + component,
      value: { kind: 'quantity', amount, unit: extra.unit ?? 'mmHg' },
      reviewState: { status: 'unreviewed' },
      provenance: {
        origin: 'imported',
        sourceRecordIds: correlation ? [correlation, id] : [id],
        source: {
          system: 'healthkit',
          sourceIdentifier: 'com.example.cuff',
          sourceName: 'Synthetic Cuff',
          productType: 'Cuff1',
        },
      },
    });
  return { database, close, repository, put };
}

const now = new Date(2035, 0, 21, 18);
const day = (date: number, hour: number) => new Date(2035, 0, date, hour);

test('pairs stored components by correlation inside the Home snapshot', async () => {
  const { database, close, repository, put } = await setup();
  try {
    await saveOverviewMetricSelection(repository, ['sleep', 'bloodPressure']);
    await put('s1', 'systolic', day(20, 8), 120, 'c1');
    await put('d1', 'diastolic', day(20, 8), 80, 'c1');
    await put('s2', 'systolic', day(20, 20), 130, 'c2');
    await put('d2', 'diastolic', day(20, 20), 90, 'c2');
    await put('lonely', 'systolic', day(21, 9), 170);
    await put('other-kind', 'diastolic', day(21, 9), 60, 'c3', {
      observationKind: 'other',
    });
    await put('future-s', 'systolic', day(21, 20), 150, 'c4');
    await put('future-d', 'diastolic', day(21, 20), 95, 'c4');
    const { chart, selection } = await readSelectedOverviewProjection(
      database,
      now,
    );
    expect(selection).toEqual(['sleep', 'bloodPressure']);
    const pressure = chart.metrics.bloodPressure;
    expect(pressure?.bloodPressure).toMatchObject({
      systolic: 130,
      diastolic: 90,
      // Only the one-sided measurement; non-measurements and future
      // records are outside the read altogether.
      excluded: 1,
    });
    expect(pressure?.measuredAt).toBe(day(20, 20).toISOString());
    expect(pressure?.days.find(item => item.value !== null)).toMatchObject({
      value: 125,
      range: { minimum: 120, maximum: 130, samples: 2 },
    });
    expect(chart).not.toHaveProperty('bloodPressureEmpty');
  } finally {
    close();
  }
});

test('reports an all-excluded window without a value, and nothing when unselected', async () => {
  const { database, close, repository, put } = await setup();
  try {
    await put('s1', 'systolic', day(19, 8), 120);
    await put('d1', 'diastolic', day(19, 8), 80);
    await put('s2', 'systolic', day(20, 8), 80, 'c2');
    await put('d2', 'diastolic', day(20, 8), 90, 'c2');
    await saveOverviewMetricSelection(repository, ['sleep', 'heartRate']);
    const unselected = await readSelectedOverviewProjection(database, now);
    expect(unselected.chart.metrics).not.toHaveProperty('bloodPressure');
    expect(unselected.chart).not.toHaveProperty('bloodPressureEmpty');
    await saveOverviewMetricSelection(repository, ['bloodPressure', 'sleep']);
    const { chart } = await readSelectedOverviewProjection(database, now);
    expect(chart.metrics).not.toHaveProperty('bloodPressure');
    expect(chart.bloodPressureEmpty).toBe('unpaired');
  } finally {
    close();
  }
});

test('a selection saved by a newer version keeps Home readable', async () => {
  const { database, close, repository } = await setup();
  try {
    await repository.transaction(writer =>
      writer.putSyncCheckpoint({
        key: metricSelectionKey,
        value: JSON.stringify(['bloodGlucose', 'bloodPressure', 'sleep']),
        updatedAt: now.toISOString(),
      }),
    );
    const { selection, chart } = await readSelectedOverviewProjection(
      database,
      now,
    );
    expect(selection).toEqual(['bloodPressure', 'sleep']);
    expect(chart.metrics).not.toHaveProperty('bloodPressure');
    expect(chart).not.toHaveProperty('bloodPressureEmpty');
  } finally {
    close();
  }
});
