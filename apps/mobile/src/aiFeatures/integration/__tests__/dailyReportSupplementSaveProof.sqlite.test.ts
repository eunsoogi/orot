import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { calendarTestObservation } from '../testSupport/dailyReportCalendarTestFixture';
import { calendarTestRequest } from '../testSupport/dailyReportCalendarTestFixture';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createDailyReportDeadlineContext } from '../dailyReportDeadline';
import { generateDailyReportWithCalendar } from '../dailyReportGenerationRun';
import { dailyReportSupplement } from '../dailyReportSupplement';
import {
  reportProvider,
  selectedReportProvider,
} from '../testSupport/dailyReportFailureStageFixtures';

// Consent for a text request cannot outlive the evidence it contains.
test.each([
  ['unchanged', 'completed'],
  ['removed during generation', 'failed'],
  ['removed during consent', 'failed'],
  ['revoked during consent', 'failed'],
] as const)(
  'daily text dispatch and save with supplemental evidence %s → %s',
  async (state, status) => {
    const connection = openSqliteTestDatabase(':memory:');
    const database = connection.database;
    const now = () => '2035-01-01T12:00:00Z';
    const calendar = createDailyReportCalendarWindow({
      localDate: '2035-01-01',
      timeZone: 'UTC',
      requestedAt: now(),
    });
    if (calendar.status !== 'ready') throw new Error('Expected calendar');
    try {
      await runMigrations(database);
      await createRecordRepository(database).put(
        'health_observation',
        calendarTestObservation,
      );
      const storage = createDailyReportStorage(database);
      const provider = reportProvider();
      const generate = jest.spyOn(provider, 'generate');
      const duringConsent = state.endsWith('during consent');
      let authorized = false;
      const reprove = jest.fn(async () =>
        state === 'removed during generation'
          ? generate.mock.calls.length === 0
          : !(authorized && state === 'removed during consent'),
      );
      const result = await generateDailyReportWithCalendar(
        {
          data: createLocalEvidenceData(database),
          storage,
          consent: {
            authorize: async () => {
              authorized = true;
              return 'authorized';
            },
          },
          now,
          createRunId: () => 'photo-proof-run',
          resolveSelected: async () =>
            selectedReportProvider(provider, duringConsent),
          deadlineContext: createDailyReportDeadlineContext(),
          conversationSupplement: dailyReportSupplement({
            day: calendar.context,
            observations: [
              { id: 'image-1', visualObservation: '손등의 붉은 반점' },
            ],
            presentation: {
              sources: [
                {
                  id: 'image-1',
                  replyId: 'photo-reply:' + '1'.repeat(32),
                  position: 1,
                  label: '대화 사진 · 첨부일 2035-01-01',
                  submittedAt: '2035-01-01T03:00:00.000Z',
                },
              ],
            },
            current: () => !(authorized && state === 'revoked during consent'),
            reprove,
          }),
        },
        calendarTestRequest(),
        calendar,
      );
      expect(authorized).toBe(duringConsent);
      expect(generate).toHaveBeenCalledTimes(duringConsent ? 0 : 1);
      expect(result.status).toBe(status);
      if (state === 'removed during generation')
        expect(result).toEqual({
          status: 'failed',
          code: 'source_unconfirmed_after_dispatch',
        });
      if (state !== 'revoked during consent')
        expect(reprove).toHaveBeenCalled();
      expect(
        (await storage.lookup(calendar.context.identity)).status === 'saved',
      ).toBe(status === 'completed');
    } finally {
      connection.close();
    }
  },
);
