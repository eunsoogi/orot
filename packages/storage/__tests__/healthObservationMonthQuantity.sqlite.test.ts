import { createRecordRepository, runMigrations } from '../src';
import { readHealthObservationMonthQuantity } from '../src/healthObservationMonthQuantity';
import { healthObservation, localHealthChartTimestamp as local } from './localQueryTestSupport';
import { openSqliteTestDatabase } from './sqliteTestDatabase';

const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

const window = {
  fromInclusive: local('2026-10-22T15:15:00.123456'),
  toInclusive: local('2026-11-22T15:15:00.123456'),
};
const imported = (
  id: string,
  at: string,
  amount: number,
  source = 'watch',
  unit = 'count/min',
) => ({
  ...healthObservation(id, 'heart_rate', at),
  ingestedAt: '2026-11-24T00:00:00Z',
  value: { kind: 'quantity' as const, amount, unit },
  provenance: {
    origin: 'imported' as const,
    sourceRecordIds: [id],
    source: { system: 'healthkit', sourceIdentifier: source, productType: source },
  },
});

test(`dense recent page does not hide prior measured days and combines compatible pulse without merging units (${timeZone})`, async () => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(database);
    const repo = createRecordRepository(database);
    await repo.transaction(async (writer) => {
      for (let i = 0; i < 801; i++)
        await writer.put(
          'health_observation',
          imported('recent-' + i, local('2026-11-22T13:00:00'), 60 + (i % 3)),
        );
      for (const point of [
        imported('lower-edge', window.fromInclusive, 50),
        imported('below-edge', local('2026-10-22T15:15:00.123455'), 999),
        imported('upper-edge', window.toInclusive, 65),
        imported('above-edge', local('2026-11-22T15:15:00.123457'), 999),
        imported('first-old', local('2026-11-01T06:00:00'), 70),
        imported('second-old', local('2026-11-01T08:00:00'), 86),
        imported('other-source', local('2026-11-01T08:00:00'), 91, 'manual'),
        imported('other-unit', local('2026-11-01T08:00:00'), 100, 'watch', 'bpm'),
      ])
        await writer.put('health_observation', point);
    });
    const page = await repo.listHealthObservationPage(null, 50, {
      category: 'heart_rate',
      ...window,
    });
    expect(page.nextCursor).not.toBeNull();
    expect(
      page.records.every(
        (r) =>
          r.effectiveAt >= local('2026-11-22T00:00:00') &&
          r.effectiveAt < local('2026-11-23T00:00:00'),
      ),
    ).toBe(true);
    for (const [id, amount] of [
      ['unknown-sensor-a', 73],
      ['unknown-sensor-b', 75],
    ] as const) {
      const observed = imported(id, local('2026-11-02T08:00:00'), amount);
      await repo.put('health_observation', {
        ...observed,
        provenance: {
          ...observed.provenance,
          source: { system: 'healthkit', sourceName: 'Same display name' },
        },
      });
    }
    const captured: string[] = [];
    const rows = await readHealthObservationMonthQuantity(
      {
        async execute(q, params) {
          const plan = await database.execute('EXPLAIN QUERY PLAN ' + q, params);
          captured.push(...plan.rows.map((r) => String(r.detail)));
          return database.execute(q, params);
        },
      },
      'heart_rate',
      window,
    );
    expect(captured.join('\n')).toMatch(
      /SEARCH health_observations USING INDEX health_observations_library_workouts_idx/,
    );
    expect(rows).toHaveLength(5);
    const unknownOriginals = rows.find((r) => r.mean === 74);
    expect(unknownOriginals).toMatchObject({ min: 73, max: 75, sampleCount: 2, sum: 148 });
    // Exact measurements still count, but chart provenance does not export anonymous IDs.
    expect(unknownOriginals?.contributingSources).toBeUndefined();
    expect(unknownOriginals?.source).toContain('Same display name');
    expect(JSON.stringify(rows)).not.toContain('unknown-sensor-');
    const compatible = rows.find((r) => r.sum === 247);
    expect(compatible).toMatchObject({
      min: 70,
      max: 91,
      sampleCount: 3,
    });
    expect(compatible?.contributingSources).toHaveLength(2);
    expect(rows.find((r) => r.sampleCount === 802)).toMatchObject({ min: 60, max: 65, sum: 48926 });
    expect(rows.find((r) => r.mean === 50)).toMatchObject({
      effectiveAt: local('2026-10-22T15:15:00.123'),
      min: 50,
      max: 50,
    });
    expect(rows.find((r) => r.mean === 100)?.unit).toBe('bpm');
    expect(rows.every((r) => r.max < 999)).toBe(true);
    expect(await readHealthObservationMonthQuantity(database, 'body_mass', window)).toEqual([]);
  } finally {
    close();
  }
});

// At non-UTC offsets these observations can share a UTC date but belong to different civil days.
test(`quantity buckets separate observations across local midnight (${timeZone})`, async () => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  const fromInclusive = local('2026-11-05T23:00:00');
  const midnight = local('2026-11-06T00:00:00');
  const toInclusive = local('2026-11-06T01:00:00');
  try {
    await runMigrations(database);
    const repo = createRecordRepository(database);
    await repo.put(
      'health_observation',
      imported('before-midnight', local('2026-11-05T23:59:00'), 60),
    );
    await repo.put(
      'health_observation',
      imported('after-midnight', local('2026-11-06T00:01:00'), 80),
    );
    const rows = await readHealthObservationMonthQuantity(database, 'heart_rate', {
      fromInclusive,
      toInclusive,
    });
    expect(rows).toEqual([
      expect.objectContaining({ effectiveAt: fromInclusive, sum: 60, sampleCount: 1 }),
      expect.objectContaining({ effectiveAt: midnight, sum: 80, sampleCount: 1 }),
    ]);
  } finally {
    close();
  }
});
