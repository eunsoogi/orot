import { openOpSqliteFileQueue } from '../../../../test-support/opSqliteFileQueueFixture';
import { createDailyReportIdentity } from '@orot/domain';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import { createDailyReportService } from '../dailyReportService';
import { calendarFixture } from '../testSupport/dailyReportCalendarTestFixture';
import {
  prepareReportDatabase,
  reportProvider,
  reportRequest,
  selectedReportProvider,
} from '../testSupport/dailyReportFailureStageFixtures';

function gate() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => {
    release = resolve;
  });
  return { wait, release };
}

test.each(['continue', 'stop'] as const)(
  'an occupied SQLite owner blocks new Daily Report preparation before consent: %s',
  async mode => {
    const f = openOpSqliteFileQueue();
    const database = guardedNativeDatabase(f.database);
    const writerEntered = gate();
    const releaseWriter = gate();
    const lookupQueued = gate();
    const lookupSettled = gate();
    const calendarEntered = gate();
    const releaseCalendar = gate();
    const consentEntered = gate();
    const releaseConsent = gate();
    const controller = new AbortController();
    const calendar = calendarFixture();
    const provider = reportProvider();
    const generate = jest.spyOn(provider, 'generate');
    let writer: Promise<void> | undefined;
    let pending:
      ReturnType<ReturnType<typeof createDailyReportService>> | undefined;
    const reached = (boundary: Promise<void>) =>
      Promise.race([
        boundary,
        pending!.then(() => {
          throw new Error('Daily Report exited before the selected boundary');
        }),
      ]);

    try {
      await prepareReportDatabase(database);
      const identity = createDailyReportIdentity('2035-01-01', 'UTC');
      await expect(
        createDailyReportStorage(database).lookup(identity),
      ).resolves.toMatchObject({ status: 'missing' });

      // Hold the actual transaction owner rather than pausing an already dispatched snapshot query.
      writer = database.transaction(async tx => {
        await tx.execute('UPDATE health_observations SET id = id');
        f.mark('occupied_owner');
        writerEntered.release();
        await releaseWriter.wait;
      });
      await writerEntered.wait;
      const eventsAtAdmission = f.events.length;
      const startTransaction = f.database.transaction.bind(f.database);
      jest
        .spyOn(f.database, 'transaction')
        .mockImplementationOnce(operation => {
          const queued = startTransaction(operation);
          lookupQueued.release();
          return queued.finally(lookupSettled.release);
        });
      f.observeSubmit(query => {
        if (query.includes('FROM daily_report_heads h')) f.mark('head_sql');
      });
      const selected = jest.fn(async () => {
        f.mark('selection');
        return selectedReportProvider(provider, true);
      });
      const authorize = jest.fn(async () => {
        f.mark('consent');
        consentEntered.release();
        await releaseConsent.wait;
        return 'authorized' as const;
      });
      const run = createDailyReportService({
        database,
        now: () => '2035-01-01T12:00:00Z',
        createRunId: () => 'synthetic-queued-admission',
        captureSelectionCurrent: () => () => true,
        resolveSelected: selected,
        calendarReader: async (...args) => {
          f.mark('calendar');
          calendarEntered.release();
          await releaseCalendar.wait;
          return calendar.read(...args);
        },
        consent: { authorize },
      });
      pending = run(reportRequest(controller.signal));
      await reached(lookupQueued.wait);
      expect(f.events.slice(eventsAtAdmission)).toEqual([]);
      expect(selected).not.toHaveBeenCalled();
      expect(authorize).not.toHaveBeenCalled();
      expect(generate).not.toHaveBeenCalled();

      if (mode === 'stop') {
        const eventsAtStop = f.events.length;
        controller.abort();
        releaseWriter.release();
        await expect(pending).resolves.toMatchObject({
          status: 'failed',
          code: 'cancelled',
        });
        await writer;
        // Stop must make the already queued transaction skip the report head statement.
        await lookupSettled.wait;
        await new Promise<void>(resolve =>
          require('node:timers').setImmediate(resolve),
        );
        expect(
          f.events.slice(eventsAtStop).map(({ event }) => event),
        ).not.toContain('head_sql');
        expect(selected).not.toHaveBeenCalled();
        expect(authorize).not.toHaveBeenCalled();
        expect(generate).not.toHaveBeenCalled();
        return;
      }

      releaseWriter.release();
      await writer;
      await reached(calendarEntered.wait);
      expect(authorize).not.toHaveBeenCalled();
      expect(generate).not.toHaveBeenCalled();
      const firstStages = f.events.map(({ event }) => event);
      const ownerReleased = firstStages.indexOf('COMMIT;', eventsAtAdmission);
      expect(ownerReleased).toBeGreaterThanOrEqual(eventsAtAdmission);
      expect(firstStages.indexOf('head_sql')).toBeGreaterThan(ownerReleased);
      expect(firstStages.indexOf('calendar')).toBeGreaterThan(
        firstStages.indexOf('head_sql'),
      );

      releaseCalendar.release();
      await reached(consentEntered.wait);
      expect(selected).toHaveBeenCalledTimes(1);
      expect(authorize).toHaveBeenCalledTimes(1);
      expect(generate).not.toHaveBeenCalled();
      releaseConsent.release();
      await expect(pending).resolves.toMatchObject({ status: 'completed' });
      expect(generate).toHaveBeenCalledTimes(1);
    } finally {
      releaseWriter.release();
      releaseCalendar.release();
      releaseConsent.release();
      await writer;
      await pending;
      await f.close();
    }
  },
);
