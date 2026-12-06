import {
  createRecordRepository,
  runMigrations,
  type SqlDatabase,
} from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  calendarFixture,
  calendarReportService,
  calendarTestObservation,
  calendarTestRequest,
} from '../testSupport/dailyReportCalendarTestFixture';

/** A Calendar store notice that arrives after the new Daily Report's save
 * transaction committed, before the save returns. */
const notices = {
  // Access withdrawn: the notice ends sync, it changes no saved range.
  'access withdrawn': (native: ReturnType<typeof calendarFixture>) =>
    native.revoke(),
  // A store-wide notice whose range read is unchanged.
  'range unchanged': (native: ReturnType<typeof calendarFixture>) =>
    native.listeners.forEach(listener => listener()),
  // The report's own Calendar range changed.
  'range changed': (native: ReturnType<typeof calendarFixture>) =>
    native.change(),
} as const;

test.each(Object.keys(notices) as (keyof typeof notices)[])(
  'a Calendar notice right after the new Daily commits (%s) invalidates it only for a changed range',
  async how => {
    const connection = openSqliteTestDatabase(':memory:');
    const native = calendarFixture();
    let committing = false;
    let noticed = false;
    const database: SqlDatabase = {
      execute: (sql, params) => connection.database.execute(sql, params),
      transaction: async operation => {
        const result = await connection.database.transaction(tx =>
          operation({
            ...tx,
            execute: async (sql, params) => {
              if (sql.startsWith('INSERT INTO daily_report_heads'))
                committing = true;
              return tx.execute(sql, params);
            },
          }),
        );
        // Deliver the notice once, after the publishing transaction.
        if (committing && !noticed) {
          noticed = true;
          notices[how](native);
        }
        return result;
      },
    };
    try {
      await runMigrations(database);
      await createRecordRepository(database).put(
        'health_observation',
        calendarTestObservation,
      );
      const { run } = calendarReportService(database, native);
      await run(calendarTestRequest());
      expect(noticed).toBe(true);
      const count = async (sql: string) =>
        Number((await database.execute(sql)).rows[0]?.n);
      // The committed report stays published either way.
      expect(await count('SELECT COUNT(*) AS n FROM daily_report_heads')).toBe(
        1,
      );
      expect(
        await count('SELECT COUNT(*) AS n FROM conversation_invalid_summaries'),
      ).toBe(how === 'range changed' ? 1 : 0);
      expect(native.listeners.size).toBe(0);
    } finally {
      connection.close();
    }
  },
);
