import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import {
  classifyHealthObservation,
  groupBloodPressureObservations,
} from '../../healthkit/healthRecordsLibraryModel';
import { buildHealthRecordsMonthChart } from '../../healthkit/healthRecordsMonthChart';
import { saveOverviewMetricSelection } from './metricSelection';
import { readSelectedOverviewProjection } from './selectedOverviewSnapshot';

jest.mock('../../ui/charts', () => ({ ChartPlot: () => null }));

// Synthetic records only. Only the exact spaced concepts are blood pressure;
// underscored and differently cased spellings are ordinary records, and Home
// and Records must count the same readings.
const now = new Date(2035, 0, 21, 18);
const at = (hour: number) => new Date(2035, 0, 20, hour).toISOString();
const spellings = [
  ['spaced', 'blood pressure systolic', 'blood pressure diastolic', 8],
  ['under', 'blood_pressure_systolic', 'blood_pressure_diastolic', 9],
  ['upper', 'BLOOD PRESSURE SYSTOLIC', 'BLOOD PRESSURE DIASTOLIC', 10],
  ['mixed', 'Blood_Pressure_Systolic', 'Blood_Pressure_Diastolic', 11],
] as const;

async function seed() {
  const { database, close } = openSqliteTestDatabase(':memory:');
  await runMigrations(database);
  await ensureHealthContextGeneration(database);
  const repository = createRecordRepository(database);
  for (const [name, systolic, diastolic, hour] of spellings) {
    for (const [concept, amount] of [
      [systolic, 124],
      [diastolic, 82],
    ] as const) {
      const id = name + ':' + amount;
      await repository.put('health_observation', {
        id,
        effectiveAt: at(hour),
        recordedAt: at(hour),
        ingestedAt: at(hour),
        observationKind: 'measurement',
        concept,
        value: { kind: 'quantity', amount, unit: 'mmHg' },
        reviewState: { status: 'unreviewed' },
        provenance: {
          origin: 'imported',
          sourceRecordIds: ['corr-' + name, id],
          source: {
            system: 'healthkit',
            sourceIdentifier: 'com.example.cuff',
            sourceName: 'Synthetic Cuff',
            productType: 'Cuff1',
          },
        },
      });
    }
  }
  return { database, close, repository };
}

test('Home and Records count the same readings across concept spellings', async () => {
  const { database, close, repository } = await seed();
  try {
    await saveOverviewMetricSelection(repository, ['sleep', 'bloodPressure']);
    const { chart } = await readSelectedOverviewProjection(database, now);
    const pressure = chart.metrics.bloodPressure?.bloodPressure;
    const homeReadings =
      pressure?.days.reduce((sum, item) => sum + item.samples, 0) ?? 0;
    // Other spellings are not read at all, so nothing counts as excluded.
    expect(pressure).toMatchObject({ excluded: 0 });

    const window = {
      fromInclusive: new Date(2034, 11, 22).toISOString(),
      toInclusive: now.toISOString(),
    };
    const page = await repository.listHealthObservationPage(null, 50, {
      category: 'blood_pressure',
      ...window,
    });
    expect(
      page.records.every(
        item => classifyHealthObservation(item) === 'blood_pressure',
      ),
    ).toBe(true);
    const recordsReadings = groupBloodPressureObservations(page.records).length;
    expect(homeReadings).toBe(1);
    expect(recordsReadings).toBe(homeReadings);

    // The other spellings stay visible as ordinary records, not lost.
    const other = await repository.listHealthObservationPage(null, 50, {
      category: 'other',
      ...window,
    });
    expect(
      other.records
        .filter(item => classifyHealthObservation(item) === 'other')
        .map(item => item.id)
        .sort(),
    ).toEqual([
      'mixed:124',
      'mixed:82',
      'under:124',
      'under:82',
      'upper:124',
      'upper:82',
    ]);

    const month = buildHealthRecordsMonthChart(
      'blood_pressure',
      window,
      await repository.listHealthObservationMonthChart(
        'blood_pressure',
        window,
      ),
    );
    expect(
      month.data.series.map(item => [item.label, item.points.length]).sort(),
    ).toEqual([
      ['수축기', 1],
      ['이완기', 1],
    ]);
  } finally {
    close();
  }
});
