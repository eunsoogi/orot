import {
  createRecordRepository,
  runMigrations,
  type SqlDatabase,
  type SqlExecutor,
} from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { ensureHealthContextGeneration } from '../generation';
import { createHealthContextReader } from '../reader';

const window = {
  fromInclusive: '2026-01-01T00:00:00Z',
  toExclusive: '2026-01-10T00:00:00Z',
  timeZone: 'UTC',
};

function spyDatabase(database: SqlDatabase) {
  const ddl: string[] = [];
  const wrap = (executor: SqlExecutor): SqlExecutor => ({
    ...executor,
    execute: (sql, params) => {
      if (/^\s*(CREATE|DROP|ALTER)\b/i.test(sql)) ddl.push(sql);
      return executor.execute(sql, params);
    },
  });
  return {
    ddl,
    facade: {
      ...database,
      ...wrap(database),
      transaction: op => database.transaction(tx => op({ ...tx, ...wrap(tx) })),
    } as SqlDatabase,
  };
}

test('createHealthContextReader skips generation DDL on a preinstalled database and repairs if missing', async () => {
  const connection = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(connection.database);
    await ensureHealthContextGeneration(connection.database);
    await createRecordRepository(connection.database).put(
      'health_observation',
      healthObservation('hr-1', 'heart_rate', '2026-01-04T12:00:00Z'),
    );

    const preinstalled = spyDatabase(connection.database);
    const reader = createHealthContextReader(preinstalled.facade);
    const report = await reader(window, ['measurements']);
    expect(report.quantities[0]?.concept).toBe('heart_rate');
    expect(preinstalled.ddl).toHaveLength(0);

    // Dropping a generation trigger must force full reinstallation on a new reader.
    await connection.database.execute(
      'DROP TRIGGER health_context_symptom_fenced',
    );
    const repaired = spyDatabase(connection.database);
    const nextReader = createHealthContextReader(repaired.facade);
    const nextReport = await nextReader(window, ['measurements']);
    expect(nextReport.quantities[0]?.concept).toBe('heart_rate');
    expect(repaired.ddl.length).toBeGreaterThan(0);
  } finally {
    connection.close();
  }
});
