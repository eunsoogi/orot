import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { buildHealthRecordsMonthChart } from '../../healthkit/healthRecordsMonthChart';
import { projectOverviewMetricSnapshot } from './metricLoader';

test.each([
  ['body_mass', 'weight'],
  ['weight', 'body_mass'],
] as const)(
  'both surfaces select the latest kg reading when %s precedes %s',
  async (earlier, later) => {
    const { database, close } = openSqliteTestDatabase(':memory:');
    const time = (hour: number) => new Date(2035, 0, 13, hour).toISOString();
    const window = { fromInclusive: time(0), toInclusive: time(13) };
    try {
      await runMigrations(database);
      await ensureHealthContextGeneration(database);
      const repository = createRecordRepository(database);
      for (const [concept, unit, hour, amount, source] of [
        [earlier, 'kg', 7, 71, 'scale-a'],
        [later, 'kg', 8, 73, 'scale-b'],
        ['weight', 'lb', 9, 160, 'scale-c'],
        ['heart_rate', 'count/min', 8, 60, 'wearable-a'],
        ['heart_rate', 'count/min', 9, 90, 'wearable-b'],
        ['workout_duration', 'min', 10, 20, 'workout-a'],
        ['workout_duration', 'min', 11, 30, 'workout-b'],
      ] as const) {
        const id = `synthetic-${concept}-${hour}`;
        await repository.put('health_observation', {
          id,
          effectiveAt: time(hour),
          recordedAt: time(hour),
          ingestedAt: time(hour),
          observationKind: 'measurement',
          concept,
          value: { kind: 'quantity', amount, unit },
          reviewState: { status: 'unreviewed' },
          provenance: {
            origin: 'imported',
            sourceRecordIds: [id],
            source: { system: 'healthkit', sourceIdentifier: source },
          },
        });
      }
      const { metrics } = await projectOverviewMetricSnapshot(
        database,
        new Date(time(13)),
        ['bodyMass', 'heartRate', 'workouts'],
        undefined,
        'overview-display',
      );
      const bodyMass = await repository.listHealthObservationMonthChart(
        'body_mass',
        window,
      );
      const heartRate = await repository.listHealthObservationMonthChart(
        'heart_rate',
        window,
      );
      const workouts = await repository.listHealthObservationMonthChart(
        'workouts',
        window,
      );

      expect(metrics.heartRate?.days.at(-1)).toMatchObject({
        value: 75,
        range: { minimum: 60, maximum: 90, samples: 2 },
      });
      expect(heartRate).toMatchObject({
        rows: [{ mean: 75, min: 60, max: 90, sampleCount: 2 }],
      });
      expect(metrics.workouts?.latest.value).toBe(50);
      expect(workouts).toMatchObject({ rows: [{ sum: 50, sampleCount: 2 }] });
      expect(metrics.bodyMass?.latest.value).toBe(73);
      expect(bodyMass).toMatchObject({
        rows: [
          { concept: 'body_mass', unit: 'kg', mean: 73, sampleCount: 1 },
          { concept: 'body_mass', unit: 'lb', mean: 160, sampleCount: 1 },
        ],
      });
      const recordsChart = buildHealthRecordsMonthChart(
        'body_mass',
        window,
        bodyMass,
      );
      expect(recordsChart.data.series).toMatchObject([
        { unit: 'kg', points: [{ value: 73 }] },
        { unit: 'lb', points: [{ value: 160 }] },
      ]);
      const originals = await repository.list('health_observation');
      expect(originals).toHaveLength(7);
      expect(originals).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: `synthetic-${earlier}-7`,
            concept: earlier,
          }),
          expect.objectContaining({
            id: `synthetic-${later}-8`,
            concept: later,
          }),
        ]),
      );
    } finally {
      close();
    }
  },
);
