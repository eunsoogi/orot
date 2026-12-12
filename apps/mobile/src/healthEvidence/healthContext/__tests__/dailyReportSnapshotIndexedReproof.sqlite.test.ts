import { createRecordRepository } from '@orot/storage';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { openFinalSaveSqlite } from '../../../storage/testSupport/finalSaveSqlite';
import { createDailyReportSnapshotRefresh } from '../../../aiFeatures/integration/dailyReportSnapshotRefresh';
import { prepareReportDatabase } from '../../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { readDailyReportSnapshot } from '../dailyReportSnapshot';
import { createDailyReportCalendarWindow } from '../dailyReportWindow';

test('indexed preparation and fresh reproof preserve exact ranked output and still reject changed sources', async () => {
  const f = openFinalSaveSqlite(true);
  try {
    await prepareReportDatabase(f.database);
    const day = createDailyReportCalendarWindow({
      localDate: '2035-01-01',
      timeZone: 'UTC',
      requestedAt: '2035-01-01T12:00:00Z',
    });
    if (day.status !== 'ready') throw Error('Missing synthetic report day');
    const repository = createRecordRepository(f.database);
    const highPressure = {
      ...healthObservation(
        'high-pressure',
        'blood pressure systolic',
        '2035-01-01T01:30:00Z',
      ),
      value: { kind: 'quantity' as const, amount: 181, unit: 'mmHg' },
    };
    for (const record of [
      highPressure,
      healthObservation('step', 'step_count', '2035-01-01T02:00:00Z'),
      healthObservation(
        'sleep-overlap',
        'HKCategoryTypeIdentifierSleepAnalysis',
        '2034-12-31T22:00:00Z',
        undefined,
        undefined,
        '2035-01-01T06:00:00Z',
      ),
      healthObservation('old', 'heart_rate', '2034-12-01T01:00:00Z'),
    ]) {
      await repository.put('health_observation', {
        ...record,
        ingestedAt: '2035-01-01T06:30:00Z',
      });
    }
    const read = (signal?: AbortSignal) =>
      readDailyReportSnapshot(f.database, day.context, {}, signal);
    const statements: string[] = [];
    f.hooks.afterStatement = sql => statements.push(sql);
    const indexed = await read();
    expect(indexed.sourceSnapshot.records[0]?.recordId).toBe('high-pressure');
    expect(
      indexed.sourceSnapshot.records.some(
        row => row.recordId === 'sleep-overlap',
      ),
    ).toBe(true);
    expect(
      statements.filter(sql => sql.includes('AS observation_cohort')),
    ).toHaveLength(1);
    const { rows } = await f.database.execute(
      "SELECT sql FROM sqlite_master WHERE name = 'health_context_heart_covering'",
    );
    const ddl = rows[0]?.sql;
    if (typeof ddl !== 'string') throw Error('Missing canonical index');
    await f.database.execute('DROP INDEX health_context_heart_covering');
    await f.database.execute(
      'CREATE INDEX health_context_heart_covering ON health_observations (id) WHERE id IS NULL',
    );
    statements.length = 0;
    expect(await read()).toEqual(indexed);
    expect(statements.some(sql => sql.includes('AS observation_cohort'))).toBe(
      false,
    );
    await f.database.execute('DROP INDEX health_context_heart_covering');
    await f.database.execute(ddl);
    const refresh = createDailyReportSnapshotRefresh(
      f.database,
      indexed,
      day.context,
      {},
    );
    const signal = new AbortController().signal;
    statements.length = 0;
    expect(await refresh(signal)).toEqual(indexed);
    expect(
      statements.filter(sql => sql.includes('AS observation_cohort')),
    ).toHaveLength(1);
    await repository.put('health_observation', {
      ...highPressure,
      value: { kind: 'quantity', amount: 190, unit: 'mmHg' },
      ingestedAt: '2035-01-01T07:30:00Z',
    });
    expect(await refresh(signal)).toBeNull();
    const stop = new AbortController();
    f.hooks.beforeStatement = sql => {
      if (sql.includes('AS observation_cohort')) stop.abort();
    };
    await expect(read(stop.signal)).rejects.toThrow(/cancelled/);
  } finally {
    f.close();
  }
});
