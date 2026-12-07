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

type Native = ReturnType<typeof calendarFixture>;

/** A Calendar store notice that arrives after the new Daily Report's save
 * transaction committed, before the save returns. `kept` is whether the
 * saved copy stays valid under the same rule as any later use of it. */
const notices = {
  'no notice': { kept: true, deliver: (_: Native) => {} },
  // Access withdrawn: the notice ends sync, it changes no saved range.
  'access withdrawn': { kept: true, deliver: (n: Native) => n.revoke() },
  // A store-wide notice whose range read is unchanged.
  'range unchanged': {
    kept: true,
    deliver: (n: Native) => n.listeners.forEach(listener => listener()),
  },
  // An event in the report's own range was edited.
  'event edited': {
    kept: false,
    deliver: (n: Native) => {
      const list = n.bridge.listEventsInRange;
      n.bridge.listEventsInRange = async (...range) => {
        const result = await list(...range);
        return {
          ...result,
          events: result.events.map(item => ({
            ...item,
            calendarStatus: 'confirmed' as const,
          })),
        };
      };
      n.listeners.forEach(listener => listener());
    },
  },
  // The events in the report's own range were deleted.
  'events deleted': { kept: false, deliver: (n: Native) => n.change() },
} as const;

test.each(Object.keys(notices) as (keyof typeof notices)[])(
  'the first Daily run after a post-commit Calendar notice (%s) completes unless the range changed',
  async how => {
    const { kept, deliver } = notices[how];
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
          deliver(native);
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
      const { run, generate } = calendarReportService(database, native);
      const first = await run(calendarTestRequest());
      expect(noticed).toBe(true);
      expect(first).toMatchObject(
        kept
          ? { status: 'completed', runId: 'calendar-report' }
          : { status: 'failed', code: 'source_unconfirmed_after_dispatch' },
      );
      const count = async (sql: string) =>
        Number((await database.execute(sql)).rows[0]?.n);
      // The committed report stays published either way.
      expect(await count('SELECT COUNT(*) AS n FROM daily_report_heads')).toBe(
        1,
      );
      expect(
        await count('SELECT COUNT(*) AS n FROM conversation_invalid_summaries'),
      ).toBe(kept ? 0 : 1);
      expect(native.listeners.size).toBe(0);
      if (kept) {
        // Asking again reuses the saved copy without another model call.
        const calls = generate.mock.calls.length;
        expect(await run(calendarTestRequest())).toMatchObject({
          status: 'reused',
        });
        expect(generate.mock.calls.length).toBe(calls);
      }
    } finally {
      connection.close();
    }
  },
);
