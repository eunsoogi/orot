import { createRecordRepository, runMigrations } from '../src';
import { readHealthObservationMonthChart } from '../src/healthObservationMonthChart';
import { healthObservation } from './localQueryTestSupport';
import { openSqliteTestDatabase } from './sqliteTestDatabase';

test.each(['phone', 'watch'])(
  'Records keeps disjoint Steps packets and raw observations (%s)',
  (source) => checkPackets(source),
);

test('Records marks one packet per day as partial when a packet crosses midnight', () =>
  checkPackets('watch', true));

async function checkPackets(second: string, boundaryOnly = false) {
  const fixture = openSqliteTestDatabase(':memory:');
  try {
    const db = fixture.database;
    await runMigrations(db);
    const records = createRecordRepository(db);
    const date = (day: number, time: string) => {
      const [hour, minute] = time.split(':').map(Number);
      return new Date(2026, 9, day, hour!, minute!).toISOString();
    };
    const packet = async (
      id: string,
      start: string,
      end: string | undefined,
      source: string,
      count: number,
    ) => {
      const row = healthObservation(id, 'step_count', start);
      await records.put('health_observation', {
        ...row,
        ingestedAt: start,
        ...(end ? { endedAt: end } : {}),
        value: { kind: 'quantity', amount: count, unit: 'count' },
        provenance: {
          ...row.provenance,
          source: { system: 'healthkit', sourceIdentifier: source },
        },
      });
    };
    if (boundaryOnly) {
      await packet('night', date(14, '23:55'), date(15, '00:05'), 'watch', 100);
      await packet('next', date(15, '00:00'), date(15, '00:05'), 'watch', 50);
      for (const firstDay of [14, 15]) {
        const result = await readHealthObservationMonthChart(db, 'steps', {
          fromInclusive: date(firstDay, '00:00'),
          toInclusive: date(15, '23:00'),
        });
        expect(result).toMatchObject({
          kind: 'quantity',
          incomplete: true,
          rows: [{ sum: 50, sampleCount: 1, partial: true }],
        });
        if (result.kind === 'quantity') expect(result.rows).toHaveLength(1);
      }
      return;
    }
    await packet('watch', date(14, '07:00'), date(14, '08:00'), 'watch', 100);
    await packet('overlap', date(14, '07:30'), date(14, '09:00'), second, 120);
    await packet('later', date(14, '09:00'), date(14, '10:00'), second, 200);
    await packet('night', date(14, '23:55'), date(15, '00:05'), 'watch', 999);
    await packet('next', date(15, '07:00'), undefined, 'watch', 101);
    const result = await readHealthObservationMonthChart(db, 'steps', {
      fromInclusive: date(14, '00:00'),
      toInclusive: date(15, '23:00'),
    });
    expect(result).toMatchObject({
      kind: 'quantity',
      incomplete: true,
      rows: [
        { sum: 300, sampleCount: 2, partial: true },
        { sum: 101, sampleCount: 1, partial: true },
      ],
    });
    expect(await records.list('health_observation')).toHaveLength(5);
  } finally {
    fixture.close();
  }
}
