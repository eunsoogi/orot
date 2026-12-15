import { withMigratedConnection } from '../../../test-support/withMigratedDatabase';
import { createRecordRepository } from '@orot/storage';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/testSupport/localEvidenceTestSupport';
import { projectOverviewMetricSnapshot } from './metricLoader';

test('combines raw BPM sources only in the protected chart presentation', async () => {
  await withMigratedConnection(
    createHealthEvidenceTestDatabase(),
    async ({ database }) => {
      await ensureHealthContextGeneration(database);
      const records = createRecordRepository(database);
      const now = new Date('2026-10-15T12:00:00Z');
      for (const [source, hour, amount] of [
        ['Watch', '10', 60],
        ['Other', '11', 100],
      ] as const) {
        const sample = healthObservation(
          source,
          'heart_rate',
          `2026-10-14T${hour}:00:00Z`,
        );
        await records.put('health_observation', {
          ...sample,
          ingestedAt: now.toISOString(),
          value: { kind: 'quantity', amount, unit: 'count/min' },
          provenance: {
            ...sample.provenance,
            source: {
              system: 'healthkit',
              sourceIdentifier: source,
              sourceName: source,
            },
          },
        });
      }
      const display = await projectOverviewMetricSnapshot(
        database,
        now,
        ['heartRate'],
        undefined,
        'overview-display',
      );
      expect(display.metrics.heartRate?.source).toBe('Other, Watch');
      expect(display.metrics.heartRate?.days.at(-2)).toMatchObject({
        value: 80,
        range: { minimum: 60, maximum: 100, samples: 2 },
      });
      expect(display.metrics.heartRate?.comparison).toBeNull();
      const legacy = await projectOverviewMetricSnapshot(database, now);
      expect(legacy.metrics.heartRate?.days.at(-2)?.range?.samples).toBe(1);
    },
  );
});
