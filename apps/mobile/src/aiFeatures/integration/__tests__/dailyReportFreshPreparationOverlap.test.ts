import { dailyTestConsent } from '../testSupport/dailyTestConsent';
import { openOpSqliteFileQueue } from '../../../../test-support/opSqliteFileQueueFixture';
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
  const wait = new Promise<void>(resolve => (release = resolve));
  return { wait, release };
}

test.each(['current', 'no witness', 'replaced'] as const)(
  'fresh preparation preserves exact ownership and actual Read: %s',
  async mode => {
    const f = openOpSqliteFileQueue();
    const calendar = calendarFixture();
    const enteredCalendar = gate();
    const releaseCalendar = gate();
    const releaseSql = gate();
    const providerEntered = gate();
    const releaseProvider = gate();
    const signal = new AbortController();
    let sourceReads = 0;
    let calendarStarted = false;
    let pending:
      ReturnType<ReturnType<typeof createDailyReportService>> | undefined;
    try {
      await prepareReportDatabase(f.database);
      f.delayWorker(async query => {
        // Arm after the initial report lookup has completed. This PRAGMA is
        // the snapshot's first local worker operation, not a fake app timer.
        if (calendarStarted && query === 'PRAGMA temp_store = MEMORY') {
          sourceReads++;
          if (sourceReads === 1) await releaseSql.wait;
        }
      });
      const provider = reportProvider();
      const complete = provider.generate.bind(provider);
      const generate = jest
        .spyOn(provider, 'generate')
        .mockImplementationOnce(async (...args) => {
          providerEntered.release();
          await releaseProvider.wait;
          return complete(...args);
        });
      const retired = reportProvider();
      const retiredGenerate = jest.spyOn(retired, 'generate');
      let witnessCurrent = true;
      const authorize = jest.fn(async () => 'authorized' as const);
      const resolveSelected = jest.fn(async () =>
        selectedReportProvider(
          mode === 'replaced' && witnessCurrent ? retired : provider,
          true,
        ),
      );
      const onProviderReceipt = jest.fn();
      const run = createDailyReportService({
        database: f.database,
        now: () => '2035-01-01T12:00:00Z',
        createRunId: () => 'synthetic-fresh-preparation',
        captureSelectionCurrent: () =>
          mode === 'no witness' ? undefined : () => witnessCurrent,
        resolveSelected,
        consent: dailyTestConsent(authorize),
        calendarReader: async (...args) => {
          calendarStarted = true;
          enteredCalendar.release();
          await releaseCalendar.wait;
          return calendar.read(...args);
        },
      });
      pending = run({
        ...reportRequest(signal.signal),
        observer: { onProviderReceipt },
      });
      const stage = (wait: Promise<void>) =>
        Promise.race([
          wait,
          pending!.then(() => {
            throw Error('Fresh report exited before the held stage.');
          }),
        ]);
      await stage(enteredCalendar.wait);
      for (let turn = 0; turn < 30 && sourceReads === 0; turn++)
        await new Promise<void>(resolve =>
          require('node:timers').setImmediate(resolve),
        );
      const early = mode === 'no witness' ? 0 : 1;
      expect(resolveSelected).toHaveBeenCalledTimes(early);
      expect(sourceReads).toBe(early);
      expect(authorize).not.toHaveBeenCalled();
      expect(generate).not.toHaveBeenCalled();
      expect(onProviderReceipt).not.toHaveBeenCalled();
      if (mode === 'replaced') witnessCurrent = false;
      releaseCalendar.release();
      expect(authorize).not.toHaveBeenCalled();
      releaseSql.release();
      await stage(providerEntered.wait);
      expect(authorize).toHaveBeenCalledTimes(1);
      expect(sourceReads).toBe(mode === 'replaced' ? 4 : 3);
      expect(resolveSelected).toHaveBeenCalledTimes(
        mode === 'replaced' ? 2 : 1,
      );
      expect(onProviderReceipt).not.toHaveBeenCalled();
      releaseProvider.release();
      await expect(pending).resolves.toMatchObject({ status: 'completed' });
      expect(generate).toHaveBeenCalledTimes(1);
      expect(retiredGenerate).not.toHaveBeenCalled();
      expect(onProviderReceipt.mock.calls).toEqual([['response_started']]);
      expect(calendar.listeners.size).toBe(0);
    } finally {
      releaseCalendar.release();
      releaseSql.release();
      releaseProvider.release();
      await pending;
      await f.close();
    }
  },
);
