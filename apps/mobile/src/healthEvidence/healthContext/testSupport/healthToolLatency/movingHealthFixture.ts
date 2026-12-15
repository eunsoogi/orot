import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { healthObservation } from '../../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { withMigratedDatabase } from '../../../../../test-support/withMigratedDatabase';
import { ensureHealthContextGeneration } from '../../generation';
import { createHealthToolCaller } from './healthToolLatency';
import { installHealthToolProbe } from './healthToolProbe';
import { SYNTHETIC_HEALTH_END_AT } from './syntheticHealthShapes';

export const firstEnd = SYNTHETIC_HEALTH_END_AT;
export const later = '2026-11-20T17:01:00.000Z';
export const earlier = '2026-11-20T16:30:00.000Z';
export const initialRecord = {
  ...healthObservation('baseline', 'body_mass', earlier),
  ingestedAt: earlier,
};

type Caller = ReturnType<typeof createHealthToolCaller>;
export type HealthCall = Awaited<ReturnType<Caller>>;

/** A single synthetic observation keeps availability resolvable while a test changes
 * the other sources. Each new caller owns a distinct reader and cache. */
export async function withMovingHealthFixture(
  run: (input: {
    database: SqlDatabase;
    records: ReturnType<typeof createRecordRepository>;
    call: Caller;
    newReader: () => Caller;
  }) => Promise<void>,
) {
  await withMigratedDatabase(async ({ database }) => {
    await ensureHealthContextGeneration(database);
    const records = createRecordRepository(database);
    await records.put('health_observation', initialRecord);
    const probe = installHealthToolProbe(database);
    const newReader = () => createHealthToolCaller(probe);
    try {
      await run({ database, records, call: newReader(), newReader });
    } finally {
      probe.dispose();
    }
  });
}

export function expectRecalculation(result: HealthCall, end: string) {
  expect(result.timeline.counts.aggregateStatements).toMatchObject({
    quantities_measurements: 1,
    medications: 1,
    sleep: 1,
    symptoms: 2,
  });
  for (const item of result.batch.items)
    expect(result.registry.resolve(item)?.locator).toMatchObject({
      window: { toExclusive: end },
    });
}

export function expectReuse(first: HealthCall, second: HealthCall) {
  expect(second.timeline.counts.aggregateStatements).toEqual({});
  expect(second.timeline.counts.cacheDecisions).toEqual({
    committed_hit: first.batch.items.length * 2,
  });
  expect(second.timeline.counts.calendarEnumerations).toBe(0);
  expect(second.batch).toEqual(first.batch);
  expect(second.registry.snapshot()).toEqual(first.registry.snapshot());
}
