import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { projectOverviewDisplaySteps } from './overviewDisplaySteps';
import { projectOverviewMetricSnapshot } from './metricLoader';

test('reuses overlap selection for multiple packets from one admitted tracker', async () => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  const time = (hour: number) => new Date(2035, 0, 13, hour).toISOString();
  try {
    await runMigrations(database);
    await ensureHealthContextGeneration(database);
    const repository = createRecordRepository(database);
    for (const { id, start, end, count } of [
      { id: 'first', start: 7, end: 8, count: 100 },
      { id: 'overlap', start: 7, end: 9, count: 120 },
      { id: 'disjoint', start: 9, end: 10, count: 200 },
    ]) {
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
          source: { system: 'healthkit', sourceIdentifier: 'synthetic-watch' },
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
    const selected = await projectOverviewDisplaySteps(
      database,
      deferredSteps!,
    );
    expect(selected?.latest.value).toBe(300);
    expect(selected?.days.at(-1)).toEqual({
      date: '2035-01-13',
      value: 300,
      partial: true,
    });
    expect(selected?.days.slice(0, -1).every(day => day.value === null)).toBe(
      true,
    );
    expect(await repository.list('health_observation')).toHaveLength(3);
  } finally {
    close();
  }
});
