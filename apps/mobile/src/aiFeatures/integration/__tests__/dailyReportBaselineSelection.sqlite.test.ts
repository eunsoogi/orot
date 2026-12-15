import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import { readDailyReportBaseline } from '../../../healthEvidence/healthContext/dailyReportBaseline';
import { calendarTestObservation } from '../testSupport/dailyReportCalendarTestFixture';

test('projects each requested Daily baseline sensor once without dropping linked observations', async () => {
  const { database, close } = openSqliteTestDatabase(':memory:');
  const sourced = (
    id: string,
    at: string,
    sensor: number,
    hardwareVersion = 'same',
  ) => {
    return {
      kind: 'health_observation' as const,
      record: {
        ...calendarTestObservation,
        id,
        effectiveAt: at,
        recordedAt: at,
        ingestedAt: at,
        concept: 'resting_heart_rate',
        value: { kind: 'quantity' as const, amount: 70, unit: 'count/min' },
        provenance: {
          origin: 'device_recorded' as const,
          sourceRecordIds: [],
          source: {
            system: 'synthetic',
            sourceIdentifier: `sensor-${sensor}`,
            device: { hardwareVersion },
          },
        },
      },
    };
  };
  try {
    await runMigrations(database);
    const current = Array.from({ length: 48 }, (_, i) =>
      sourced(`current-${i}`, '2035-01-01T01:00:00Z', i % 4),
    );
    const observations = [
      ...Array.from({ length: 4 }, (_, i) =>
        sourced(`matched-${i}`, '2034-12-31T01:00:00Z', i),
      ),
      sourced('additional-same-sensor', '2034-12-30T01:00:00Z', 0),
      sourced('different-device', '2034-12-31T01:10:00Z', 0, 'other'),
      sourced('outside-period', '2034-11-28T01:00:00Z', 0),
    ];
    const records = createRecordRepository(database);
    for (const entry of observations)
      await records.put('health_observation', entry.record);
    const day = createDailyReportCalendarWindow({
      localDate: '2035-01-01',
      timeZone: 'UTC',
      requestedAt: '2035-01-01T12:00:00Z',
    });
    if (day.status !== 'ready') throw new Error('fixture');
    await database.transaction(async tx => {
      const baseline = await readDailyReportBaseline(
        {
          async execute(sql, bindings = []) {
            expect(JSON.parse(String(bindings[0]))).toHaveLength(4);
            const plan = await tx.execute(
              `EXPLAIN QUERY PLAN ${sql}`,
              bindings,
            );
            expect(plan.rows.map(row => row.detail)).toContain(
              'MATERIALIZE requested',
            );
            return tx.execute(sql, bindings);
          },
        },
        day.context,
        {},
        current,
        null,
      );
      const ids = observations
        .slice(0, 5)
        .map(item => item.record.id)
        .sort();
      expect(baseline.records.map(item => item.recordId).sort()).toEqual(ids);
      expect(baseline.lineage.map(item => item.recordId).sort()).toEqual(ids);
      expect(baseline.partial).toBe(false);
    });
  } finally {
    close();
  }
});
