import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { createRecordRepository } from '@orot/storage';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { saveOverviewMetricSelection } from './metricSelection';
import { overviewBloodPressureMovement } from './overviewBloodPressureChange';
import { readSelectedOverviewProjection } from './selectedOverviewSnapshot';
import { readSelectedOverviewStepChange } from './selectedOverviewStepChange';
import { readOverviewBloodPressureFacet } from './readOverviewBloodPressureFacet';

jest.mock('../../ui/charts', () => ({ ChartPlot: () => null }));

// Synthetic components only. The fact exists exactly when the screen compares
// (§6.5), and its numbers are the screen's.
const now = new Date(2035, 0, 21, 16);
const day = (date: number, hour = 9) => new Date(2035, 0, date, hour);
type Reading = {
  date: number;
  systolic: number;
  diastolic: number;
  device?: string;
  only?: 'systolic' | 'diastolic';
  unit?: string;
};

async function compare(readings: readonly Reading[]) {
  return withMigratedDatabase(async ({ database }) => {
    await ensureHealthContextGeneration(database);
    const records = createRecordRepository(database);
    await saveOverviewMetricSelection(records, ['sleep', 'bloodPressure']);
    let n = 0;
    for (const reading of readings) {
      n += 1;
      for (const kind of ['systolic', 'diastolic'] as const) {
        if (reading.only && reading.only !== kind) continue;
        const at = day(reading.date, 8 + (n % 10)).toISOString();
        const id = `${kind}-${n}`;
        await records.put('health_observation', {
          id,
          effectiveAt: at,
          recordedAt: at,
          ingestedAt: at,
          concept: 'blood pressure ' + kind,
          observationKind: 'measurement',
          value: {
            kind: 'quantity',
            amount: reading[kind],
            unit: reading.unit ?? 'mmHg',
          },
          reviewState: { status: 'unreviewed' },
          provenance: {
            origin: 'imported',
            sourceRecordIds: [`correlation-${n}`, id],
            source: {
              system: 'healthkit',
              sourceIdentifier: 'com.example.' + (reading.device ?? 'cuff'),
              sourceName: 'Synthetic Cuff',
              productType: 'Cuff1',
            },
          },
        });
      }
    }
    const { chart } = await readSelectedOverviewProjection(database, now);
    const screen = chart.metrics.bloodPressure?.bloodPressure;
    let fact: unknown;
    await database.transaction(async tx => {
      const facet = await readOverviewBloodPressureFacet(tx, now);
      expect(facet.metric).toEqual(chart.metrics.bloodPressure);
      expect(facet.empty).toBe(chart.bloodPressureEmpty);
      fact = (
        await readSelectedOverviewStepChange(
          tx,
          now,
          new AbortController().signal,
          'bloodPressure',
        )
      )?.fact;
    });
    return {
      fact: fact as Record<string, Record<string, unknown>> | undefined,
      screen,
    };
  });
}

test('AC-C2: one previous day compares; no previous day makes no fact', async () => {
  const recent = [14, 15, 16, 17, 18, 19].map(date => ({
    date,
    systolic: 124,
    diastolic: 80,
  }));
  const one = await compare([
    { date: 10, systolic: 120, diastolic: 80 },
    ...recent,
  ]);
  expect(one.fact?.previous).toMatchObject({ recordedDays: 1 });
  expect(one.fact?.recent).toMatchObject({ recordedDays: 6 });
  const none = await compare(recent);
  expect(none.screen?.comparisonSkipped).toBe('unavailable');
  expect(none.fact).toBeUndefined();
});

test('AC-C3: a device change makes no fact while the tile keeps its value', async () => {
  const { fact, screen } = await compare([
    { date: 10, systolic: 120, diastolic: 80, device: 'old-cuff' },
    { date: 17, systolic: 130, diastolic: 84, device: 'new-cuff' },
  ]);
  expect(screen).toMatchObject({
    systolic: 130,
    diastolic: 84,
    comparisonSkipped: 'devices',
  });
  expect(fact).toBeUndefined();
});

test('another unit in the period makes no fact', async () => {
  const { fact, screen } = await compare([
    { date: 10, systolic: 120, diastolic: 80 },
    { date: 17, systolic: 124, diastolic: 78 },
    { date: 18, systolic: 16, diastolic: 10, unit: 'kPa' },
  ]);
  expect(screen?.comparisonSkipped).toBe('unavailable');
  expect(fact).toBeUndefined();
});

test.each([
  [
    '+0.4 / -0.4 reads as similar',
    [120, 80, 120.4, 79.6],
    { direction: 'similar', magnitude: 0 },
    { direction: 'similar', magnitude: 0 },
    '비슷해요',
  ],
  [
    '+0.6 / -1.4 rounds the actual difference',
    [120, 80, 120.6, 78.6],
    { direction: 'up', magnitude: 1 },
    { direction: 'down', magnitude: 1 },
    '수축기는 1 mmHg 높아지고 이완기는 1 mmHg 낮아졌어요',
  ],
] as const)(
  'AC-C4/C5: %s, with the same numbers as the screen',
  async (_name, [s1, d1, s2, d2], systolic, diastolic, sentence) => {
    const { fact, screen } = await compare([
      { date: 10, systolic: s1, diastolic: d1 },
      { date: 17, systolic: s2, diastolic: d2 },
    ]);
    expect(overviewBloodPressureMovement(screen!.comparison!)).toBe(sentence);
    expect(fact?.systolic).toEqual(systolic);
    expect(fact?.diastolic).toEqual(diastolic);
    expect(fact?.recent).toMatchObject({
      systolic: Math.round(s2),
      diastolic: Math.round(d2),
    });
  },
);

test('AC-C6: a day with only one-sided records is not a recorded day', async () => {
  const { fact } = await compare([
    { date: 10, systolic: 120, diastolic: 80 },
    { date: 11, systolic: 150, diastolic: 0, only: 'systolic' },
    { date: 17, systolic: 124, diastolic: 82 },
  ]);
  expect(fact?.previous).toMatchObject({
    recordedDays: 1,
    systolic: 120,
    diastolic: 80,
  });
});
