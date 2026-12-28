import { createRecordRepository, runMigrations } from '../src';
import { readHealthObservationMonthSleep } from '../src/healthObservationMonthSleep';
import { healthObservation, localHealthChartTimestamp as local } from './localQueryTestSupport';
import { openSqliteTestDatabase } from './sqliteTestDatabase';

const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

const sample = (
  id: string,
  effectiveAt: string,
  endedAt: string,
  source = 'watch',
  text = 'asleepCore',
) => ({
  ...healthObservation(id, 'HKCategoryTypeIdentifierSleepAnalysis', effectiveAt),
  endedAt,
  recordedAt: endedAt,
  ingestedAt: '2026-11-24T00:00:00Z',
  value: { kind: 'text' as const, text },
  provenance: {
    origin: 'imported' as const,
    sourceRecordIds: [id],
    source: { system: 'healthkit', sourceIdentifier: source, productType: source },
  },
});
const window = {
  fromInclusive: local('2026-10-22T22:00:00'),
  toInclusive: local('2026-11-22T23:30:00'),
};

test(`monthly sleep clips both boundaries and unions overlapping awake-excluded segments across local days (${timeZone})`, async () => {
  const db = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(db.database);
    const repo = createRecordRepository(db.database);
    await repo.transaction(async (writer) => {
      for (const row of [
        sample('leading', local('2026-10-22T21:00:00'), local('2026-10-23T01:30:00')),
        sample('overlap', local('2026-10-23T00:15:00'), local('2026-10-23T03:30:00')),
        sample('nested', local('2026-10-23T01:00:00'), local('2026-10-23T01:30:00')),
        sample('awake', local('2026-10-23T01:00:00'), local('2026-10-23T05:30:00'), 'watch', '2'),
        sample('phone', local('2026-10-23T02:30:00'), local('2026-10-23T04:30:00'), 'phone'),
        sample('right', local('2026-11-22T23:00:00'), local('2026-11-23T03:00:00')),
        sample('too-far', local('2026-11-22T23:35:00'), local('2026-11-23T05:00:00')),
      ])
        await writer.put('health_observation', row);
    });
    const measured = await readHealthObservationMonthSleep(db.database, window);
    expect(measured.map((row) => [row.effectiveAt, row.minutes])).toEqual([
      [local('2026-10-22T22:00:00.000'), 120],
      [local('2026-10-23T00:00:00.000'), 270],
      [local('2026-11-22T00:00:00.000'), 30],
    ]);
    expect(measured[1]?.contributingSources).toHaveLength(2);
  } finally {
    db.close();
  }
});
