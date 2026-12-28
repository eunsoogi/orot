import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import {
  calendarFixture,
  calendarReportService,
  calendarTestObservation,
  calendarTestRequest,
} from '../testSupport/dailyReportCalendarTestFixture';
import {
  createManualHistoryRepository,
  createRecordRepository,
} from '@orot/storage';
import { createCalendarBridge } from '../../../calendar/calendarBridge';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { validateDailyReportArtifact } from '../../../storage/dailyReportArtifactValidation';
import {
  prepareReportCalendar,
  reportCalendarIsCurrent,
} from '../dailyReportSystemCalendar';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';

jest.mock('../../../calendar/calendarBridge', () => ({
  createCalendarBridge: jest.fn(),
}));

/** A transient Calendar read does not positively establish a changed range.
 * Measure the strict saved report parent independently of the visible widget. */
test.each([
  'first read unavailable',
  'final proof unavailable',
  'changed range',
] as const)('the saved Daily parent after %s', async mode => {
  const native = calendarFixture();
  jest
    .mocked(createCalendarBridge)
    .mockReturnValue(native.bridge as ReturnType<typeof createCalendarBridge>);
  try {
    const window = createDailyReportCalendarWindow({
      localDate: '2035-01-01',
      timeZone: 'UTC',
      requestedAt: '2035-01-01T12:00:00Z',
    });
    if (window.status !== 'ready') throw new Error('Calendar fixture window');
    const projected = await prepareReportCalendar(window.context, native.read);
    try {
      expect(projected.facts).toHaveLength(1);
      expect(projected.binding.revision).toMatch(/^[a-f0-9]{64}$/);
    } finally {
      projected.snapshot.dispose();
    }
    await withMigratedDatabase(async ({ database }) => {
      await createRecordRepository(database).put(
        'health_observation',
        calendarTestObservation,
      );
      const { run, generate } = calendarReportService(database, native);
      const result = await run(calendarTestRequest());
      if (result.status !== 'completed')
        throw new Error('No synthetic committed report');
      expect(result.context.systemCalendar).toEqual(projected.binding);
      const history = createManualHistoryRepository(database);
      const validate = async (propagateOperationalErrors = false) => {
        let value: Awaited<ReturnType<typeof validateDailyReportArtifact>>;
        await database.transaction(async tx => {
          value = await validateDailyReportArtifact(
            tx,
            result.runId,
            history,
            propagateOperationalErrors,
          );
        });
        return value!;
      };
      const before = await validate();
      expect(before).toMatchObject({ runId: result.runId });
      const raw = async () => ({
        heads: (
          await database.execute(
            'SELECT * FROM daily_report_heads ORDER BY identity_key',
          )
        ).rows,
        records: (
          await database.execute(
            'SELECT * FROM symptom_summary_runs ORDER BY id',
          )
        ).rows,
      });
      const markers = async () =>
        (
          await database.execute(
            'SELECT id FROM conversation_invalid_summaries ORDER BY id',
          )
        ).rows;
      const original = await raw();
      expect(await markers()).toEqual([]);
      const nativeRead = native.bridge.listEventsInRange.bind(native.bridge);
      const point = mode === 'first read unavailable' ? 1 : 3;
      let calls = 0;
      let failed = false;
      const bridge = jest
        .spyOn(native.bridge, 'listEventsInRange')
        .mockImplementation(async (...args) => {
          if (mode !== 'changed range' && ++calls === point) {
            failed = true;
            throw new Error('Synthetic temporary Calendar read failure');
          }
          return nativeRead(...args);
        });
      if (mode === 'changed range') native.change();
      try {
        expect(await validate()).toBeNull();
        if (mode !== 'changed range') {
          expect(failed).toBe(true);
          expect(calls).toBe(point);
          // A strict save assertion must distinguish temporarily unavailable
          // from the typed proof that an original changed or was removed.
          calls = 0;
          failed = false;
          await expect(validate(true)).rejects.toThrow(
            'The saved Daily Calendar source could not be read.',
          );
          expect(failed).toBe(true);
          expect(calls).toBe(point);
        }
      } finally {
        bridge.mockRestore();
      }
      const calendarCurrent = await reportCalendarIsCurrent(result.context);
      expect(calendarCurrent).toBe(mode !== 'changed range');
      // Only an actual changed range can retire the saved original. Temporary
      // read failure masks that read and leaves durable admission untouched.
      expect(await raw()).toEqual(original);
      if (mode === 'changed range') {
        expect(await markers()).toEqual([{ id: result.runId }]);
        expect(await validate()).toBeNull();
      } else {
        expect(await markers()).toEqual([]);
        expect(await validate()).toEqual(before);
      }
      expect(
        (
          await createDailyReportStorage(database, native.read).lookup(
            result.context.identity,
          )
        ).status,
      ).toBe(mode === 'changed range' ? 'stale' : 'saved');
      expect(generate).toHaveBeenCalledTimes(1);
      expect(native.listeners.size).toBe(0);
    });
  } finally {
    jest.restoreAllMocks();
    jest.mocked(createCalendarBridge).mockReset();
  }
});
