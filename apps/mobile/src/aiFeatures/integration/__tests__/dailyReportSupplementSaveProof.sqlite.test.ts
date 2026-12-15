import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { calendarTestObservation } from '../testSupport/dailyReportCalendarTestFixture';
import { calendarTestRequest } from '../testSupport/dailyReportCalendarTestFixture';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createDailyReportDeadlineContext } from '../dailyReportDeadline';
import { generateDailyReportWithCalendar } from '../dailyReportGenerationRun';
import {
  reportProvider,
  selectedReportProvider,
} from '../testSupport/dailyReportFailureStageFixtures';

// A Conversation photo removed while the model runs must stop the save.
test.each([
  [true, 'completed'],
  [false, 'failed'],
] as const)(
  'daily save proof with a still-current photo set %s → %s',
  async (stillCurrent, status) => {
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
      const reprove = jest.fn(async () => stillCurrent);
      const result = await generateDailyReportWithCalendar(
        {
          data: createLocalEvidenceData(database),
          storage,
          consent: { authorize: async () => 'authorized' },
          now,
          createRunId: () => 'photo-proof-run',
          resolveSelected: async () => selectedReportProvider(reportProvider()),
          deadlineContext: createDailyReportDeadlineContext(),
          conversationSupplement: {
            records: [],
            facts: [],
            notices: [],
            includesMeals: false,
            current: () => true,
            reprove,
          },
        },
        calendarTestRequest(),
        calendar,
      );
      expect(result.status).toBe(status);
      if (!stillCurrent)
        expect(result).toEqual({
          status: 'failed',
          code: 'source_unconfirmed_after_dispatch',
        });
      expect(reprove).toHaveBeenCalled();
      expect(
        (await storage.lookup(calendar.context.identity)).status === 'saved',
      ).toBe(stillCurrent);
    } finally {
      connection.close();
    }
  },
);
