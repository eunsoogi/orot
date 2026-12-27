// Register the synthetic native fingerprint before loading production Calendar consumers.
import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import {
  calendarFixture,
  calendarReportService,
  calendarTestObservation,
  calendarTestRequest,
} from '../testSupport/dailyReportCalendarTestFixture';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { dailyReportAtomicSaveConsent } from '../testSupport/dailyReportAtomicSaveConsent';
import {
  atomicReportService,
  interleaveDailyReportSave,
  outside,
} from '../testSupport/dailyReportAtomicSaveDatabase';
import {
  prepareReportDatabase,
  reportProvider,
  reportRequest,
} from '../testSupport/dailyReportFailureStageFixtures';

test.each([
  'stop',
  'transient unavailable',
  'edit during revalidation',
] as const)(
  'post-commit Calendar check (%s) uses the same invalidation rule as strict lookup',
  async mode => {
    const connection = openSqliteTestDatabase(':memory:');
    const native = calendarFixture();
    const controller = new AbortController();
    let committing = false;
    let noticed = false;
    let postCommitReads = 0;
    const baseList = native.bridge.listEventsInRange;
    native.bridge.listEventsInRange = async (...range) => {
      if (noticed) {
        postCommitReads++;
        if (mode === 'stop' && postCommitReads === 1) controller.abort();
        if (mode === 'transient unavailable' && postCommitReads === 1)
          throw new Error('transient_calendar_bridge_error');
        if (mode === 'edit during revalidation' && postCommitReads === 2) {
          const result = await baseList(...range);
          return {
            ...result,
            events: result.events.map(item => ({
              ...item,
              calendarStatus: 'confirmed' as const,
            })),
          };
        }
      }
      return baseList(...range);
    };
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
        if (committing && !noticed) {
          noticed = true;
          native.listeners.forEach(listener => listener());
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
      const first = await run({
        ...calendarTestRequest(),
        signal: controller.signal,
      });
      expect(noticed).toBe(true);
      expect(first).toMatchObject({
        status: 'failed',
        code:
          mode === 'stop' ? 'cancelled' : 'source_unconfirmed_after_dispatch',
      });
      const invalidCount = Number(
        (
          await database.execute(
            'SELECT COUNT(*) AS n FROM conversation_invalid_summaries',
          )
        ).rows[0]?.n,
      );
      expect(invalidCount).toBe(mode === 'edit during revalidation' ? 1 : 0);
      expect(native.listeners.size).toBe(0);
      const calls = generate.mock.calls.length;
      const next = await run(calendarTestRequest());
      if (mode === 'edit during revalidation') {
        expect(next).toMatchObject({ status: 'failed', code: 'source_stale' });
      } else {
        expect(next).toMatchObject({
          status: 'reused',
          runId: 'calendar-report',
        });
        expect(generate.mock.calls.length).toBe(calls);
      }
    } finally {
      connection.close();
    }
  },
);

test.each(['model selection change', 'stop', 'event edit'] as const)(
  'replacement commit with a Calendar notice and %s keeps unchanged reports valid',
  async mode => {
    const connection = openSqliteTestDatabase(':memory:');
    const native = calendarFixture();
    const controller = new AbortController();
    const { selectionWitness, switchSelection } = dailyReportAtomicSaveConsent(
      false,
      false,
    );
    try {
      await prepareReportDatabase(connection.database);
      const repository = createRecordRepository(connection.database);
      const seeded = await atomicReportService(
        connection.database,
        reportProvider(),
        'previous',
        false,
        async () => 'authorized',
        native,
      )(reportRequest());
      expect(seeded.status).toBe('completed');
      let commitNotices = 0;
      const race = interleaveDailyReportSave(connection.database, {
        async afterProof(read) {
          if (read === 1)
            await repository.put('health_observation', outside('outside-1'));
        },
        beforeWrite() {},
        didWrite() {},
        didCommit() {
          commitNotices++;
          if (commitNotices !== 1) return;
          if (mode === 'event edit') native.change();
          else native.listeners.forEach(listener => listener());
          if (mode === 'model selection change') switchSelection();
          if (mode === 'stop') controller.abort();
        },
      });
      const model = reportProvider();
      const generate = model.generate.bind(model);
      jest.spyOn(model, 'generate').mockImplementation(async (...args) => {
        const response = await generate(...args);
        race.returned();
        return response;
      });
      const result = await atomicReportService(
        race.database,
        model,
        'replacement',
        false,
        async () => 'authorized',
        native,
        selectionWitness,
      )({
        ...reportRequest(controller.signal),
        mode: { kind: 'revise', expectedRunId: 'previous' },
      });
      expect(commitNotices).toBe(1);
      expect(result).toMatchObject({
        status: 'failed',
        code:
          mode === 'event edit'
            ? 'source_unconfirmed_after_dispatch'
            : 'cancelled',
      });
      const invalidIds = (
        await connection.database.execute(
          'SELECT id FROM conversation_invalid_summaries ORDER BY id',
        )
      ).rows.map(row => row.id);
      expect(invalidIds).toEqual(
        mode === 'event edit' ? ['previous', 'replacement'] : ['previous'],
      );
      const window = createDailyReportCalendarWindow({
        localDate: '2035-01-01',
        timeZone: 'UTC',
        requestedAt: '2035-01-01T12:00:00Z',
      });
      if (window.status !== 'ready') throw new Error('Missing synthetic day.');
      const looked = await createDailyReportStorage(
        connection.database,
        native.read,
      ).lookup(window.context.identity);
      expect(looked).toMatchObject(
        mode === 'event edit'
          ? { status: 'stale', runId: 'replacement' }
          : { status: 'saved', runId: 'replacement' },
      );
      expect(native.listeners.size).toBe(0);
    } finally {
      connection.close();
    }
  },
);
