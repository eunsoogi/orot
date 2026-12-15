import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  calendarFixture,
  calendarReportService,
  calendarTestObservation,
  calendarTestRequest,
} from '../testSupport/dailyReportCalendarTestFixture';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';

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
      await prepareBorrowedDatabase(database);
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

test.each(['stop', 'model rotation', 'read unavailable'] as const)(
  'a committed replacement is not invalidated or shown by a post-commit %s',
  async interruption => {
    const connection = openSqliteTestDatabase(':memory:');
    const native = calendarFixture();
    const request = calendarTestRequest();
    const controller = new AbortController();
    let current = true;
    let runId = 'prior';
    let hold = false;
    let committed = false;
    let enter!: () => void;
    let release!: () => void;
    const entered = new Promise<void>(resolve => {
      enter = resolve;
    });
    const waiting = new Promise<void>(resolve => {
      release = resolve;
    });
    const originalList = native.bridge.listEventsInRange;
    const database: SqlDatabase = {
      execute: (sql, params) => connection.database.execute(sql, params),
      transaction: async operation => {
        let publishesReplacement = false;
        const result = await connection.database.transaction(tx =>
          operation({
            ...tx,
            execute: (sql, params) => {
              if (hold && sql.startsWith('INSERT INTO daily_report_heads'))
                publishesReplacement = true;
              return tx.execute(sql, params);
            },
          }),
        );
        if (publishesReplacement && !committed) {
          committed = true;
          native.listeners.forEach(listener => listener());
          native.bridge.listEventsInRange = async (...range) => {
            enter();
            await waiting;
            if (interruption !== 'model rotation')
              throw new Error('synthetic range unavailable after commit');
            return originalList(...range);
          };
        }
        return result;
      },
    };
    try {
      await prepareBorrowedDatabase(database);
      await createRecordRepository(database).put(
        'health_observation',
        calendarTestObservation,
      );
      const { run, generate } = calendarReportService(
        database,
        native,
        undefined,
        {
          current: () => current,
          runId: () => runId,
        },
      );
      const prior = await run(request);
      if (prior.status !== 'completed') throw new Error(JSON.stringify(prior));
      runId = 'replacement';
      hold = true;
      const pending = run({
        ...request,
        signal: controller.signal,
        mode: { kind: 'revise', expectedRunId: prior.runId },
      });
      await entered;
      expect(committed).toBe(true);
      expect(
        (await database.execute('SELECT active_run_id FROM daily_report_heads'))
          .rows,
      ).toEqual([{ active_run_id: 'replacement' }]);
      if (interruption === 'stop') controller.abort();
      if (interruption === 'model rotation') current = false;
      release();
      const outcome = await pending;
      if (interruption === 'stop')
        // The public run cancels first; let its internal SQLite settlement finish.
        await new Promise<void>(resolve => setTimeout(resolve, 0));
      const invalid = await database.execute(
        'SELECT id FROM conversation_invalid_summaries WHERE id = ?',
        ['replacement'],
      );
      expect(invalid.rows).toEqual([]);
      expect(outcome.status).toBe('failed');
      expect(outcome).toEqual({
        status: 'failed',
        code:
          interruption === 'read unavailable'
            ? 'source_unconfirmed_after_dispatch'
            : 'cancelled',
      });
      expect(generate).toHaveBeenCalledTimes(2);
      const storage = createDailyReportStorage(database, native.read);
      if (interruption === 'read unavailable') {
        expect(await storage.lookup(prior.context.identity)).toEqual({
          status: 'error',
        });
        expect(
          (
            await database.execute(
              'SELECT id FROM conversation_invalid_summaries WHERE id = ?',
              ['replacement'],
            )
          ).rows,
        ).toEqual([]);
      }
      native.bridge.listEventsInRange = originalList;
      const reopened = await storage.lookup(prior.context.identity);
      expect(reopened).toMatchObject({ status: 'saved', runId: 'replacement' });
      expect(generate).toHaveBeenCalledTimes(2);
      expect(native.listeners.size).toBe(0);
    } finally {
      release();
      connection.close();
    }
  },
);
