import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { ensureHealthContextGeneration } from '../../../healthEvidence/healthContext/generation';
import { loadOverviewMetrics } from '../../../routes/overview/metricLoader';
import { saveOverviewMetricSelection } from '../../../routes/overview/metricSelection';
import { readSelectedOverviewStepChange } from '../../../routes/overview/selectedOverviewStepChange';
import { readSelectedOverviewStepEvidence } from '../../../routes/overview/selectedOverviewStepEvidence';

test.each([
  { metric: 'steps', concept: 'step_count', unit: 'count' },
  { metric: 'bodyMass', concept: 'body_mass', unit: 'kg' },
] as const)(
  'the $metric tool comparison requires the same recognized source as the card',
  async ({ metric, concept, unit }) => {
    const { database, close } = openSqliteTestDatabase(':memory:');
    try {
      await runMigrations(database);
      await database.transaction(ensureHealthContextGeneration);
      const records = createRecordRepository(database);
      const now = new Date(2035, 0, 21, 16);
      const signal = new AbortController().signal;
      await saveOverviewMetricSelection(records, [metric, 'sleep']);
      for (const [day, amount] of [
        [12, 40],
        [19, 50],
      ] as const) {
        const at = new Date(2035, 0, day, 12).toISOString();
        await records.put('health_observation', {
          id: 'workbench-observation-' + day,
          effectiveAt: at,
          recordedAt: at,
          ingestedAt: at,
          concept,
          observationKind: 'measurement',
          value: { kind: 'quantity', amount, unit },
          reviewState: { status: 'unreviewed' },
          // Local quantities without an identified tracker can still produce
          // a headline. The card never uses this source for a comparison.
          provenance: { origin: 'imported', sourceRecordIds: [] },
        });
      }

      const { metrics } = await loadOverviewMetrics(database, now);
      expect(metrics[metric]?.latest.value).toBe(50);
      expect(metrics[metric]?.comparison).toBeNull();
      await database.transaction(async tx => {
        expect(
          await readSelectedOverviewStepChange(tx, now, signal, metric),
        ).toBeUndefined();
        if (metric === 'steps') {
          expect(
            await readSelectedOverviewStepEvidence(tx, now, signal),
          ).toMatchObject({ metric: { latest: { value: 50 } } });
        }
      });
    } finally {
      close();
    }
  },
);
