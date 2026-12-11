import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { ensureHealthContextCoveringIndexes } from '../../healthEvidence/healthContext/healthContextCoveringIndexes';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { projectOverviewDisplaySteps } from './overviewDisplaySteps';
import { projectOverviewMetricSnapshot } from './metricLoader';

test.each([
  'overlap',
  'no-activity-index',
  'midnight',
  'window-start',
  'empty',
] as const)(
  'selects packets from one admitted tracker (%s)',
  async scenario => {
    const boundary = scenario === 'midnight';
    const { database, close } = openSqliteTestDatabase(':memory:');
    const time = (hour: number) => new Date(2035, 0, 13, hour).toISOString();
    try {
      await runMigrations(database);
      await ensureHealthContextGeneration(database);
      if (scenario === 'overlap' || scenario === 'no-activity-index')
        await ensureHealthContextCoveringIndexes(database);
      const repository = createRecordRepository(database);
      const packets =
        scenario === 'empty'
          ? []
          : scenario === 'window-start'
            ? [{ id: 'boundary', start: -337, end: -335, count: 100 }]
            : boundary
              ? [
                  { id: 'night', start: -1, end: 1, count: 100 },
                  { id: 'next', start: 0, end: 1, count: 50 },
                ]
              : [
                  { id: 'first', start: 7, end: 8, count: 100 },
                  { id: 'overlap', start: 7, end: 9, count: 120 },
                  { id: 'disjoint', start: 9, end: 10, count: 200 },
                ];
      for (const { id, start, end, count } of packets) {
        await repository.put('health_observation', {
          id,
          effectiveAt: time(start),
          endedAt: time(end),
          recordedAt: time(end),
          ingestedAt: time(end),
          observationKind: 'measurement',
          concept: 'step_count',
          value: { kind: 'quantity', amount: count, unit: 'count' },
          reviewState: { status: 'unreviewed' },
          provenance: {
            origin: 'imported',
            sourceRecordIds: [id],
            source: {
              system: 'healthkit',
              sourceIdentifier: 'synthetic-watch',
            },
          },
        });
      }
      const { deferredSteps } = await projectOverviewMetricSnapshot(
        database,
        new Date(time(12)),
        ['steps'],
        undefined,
        'overview-display',
      );
      expect(deferredSteps).toBeDefined();
      if (scenario === 'no-activity-index')
        await database.execute('DROP INDEX health_context_activity_covering');
      const selected = await projectOverviewDisplaySteps(
        database,
        deferredSteps!,
      );
      if (scenario === 'window-start' || scenario === 'empty') {
        expect(selected).toBe(
          scenario === 'window-start' ? 'partial-empty' : null,
        );
        return;
      }
      if (!selected || selected === 'partial-empty')
        throw new Error('Expected a step total');
      expect(selected.latest.value).toBe(boundary ? 50 : 300);
      expect(selected.days.at(-1)).toEqual({
        date: '2035-01-13',
        value: boundary ? 50 : 300,
        partial: true,
      });
      expect(selected.days.slice(0, -1).every(day => day.value === null)).toBe(
        true,
      );
      expect(await repository.list('health_observation')).toHaveLength(
        boundary ? 2 : 3,
      );
    } finally {
      close();
    }
  },
);
