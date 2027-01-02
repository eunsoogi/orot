import { createRecordRepository } from '@orot/storage';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import {
  firstJPEG,
  openPhotoAnalysis,
} from '../../../healthEvidence/testSupport/conversationPhotoAnalysisFixture';
import { readClearGeneration } from '../../../storage/conversationGeneration';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { createDailyReportDeadlineContext } from '../dailyReportDeadline';
import { generateDailyReportWithCalendar } from '../dailyReportGenerationRun';
import { runDailyReportWithSupplement } from '../dailyReportSupplementRun';
import {
  calendarTestObservation,
  calendarTestRequest,
} from './dailyReportCalendarTestFixture';
import {
  reportProvider,
  selectedReportProvider,
} from './dailyReportFailureStageFixtures';
import { addMeal } from './visitConversationEvidenceFixture';

type Fixture = Awaited<ReturnType<typeof openPhotoAnalysis>>;
const reportNow = () => '2035-01-01T12:00:00.000Z';

/** One new Daily Summary with one synthetic photo, saved to SQLite. `late`
 * runs as the save starts, after every earlier proof has passed. */
export async function savedDaily(
  reply: string,
  late?: (f: Fixture) => Promise<unknown>,
  /** Add a recorded lunch and a second photo whose file is missing. */
  extra?: { meal?: boolean; missingPhoto?: boolean },
) {
  const f = await openPhotoAnalysis({ reply: () => JSON.stringify([reply]) });
  const calendar = createDailyReportCalendarWindow({
    localDate: '2035-01-01',
    timeZone: 'UTC',
    requestedAt: reportNow(),
  });
  if (calendar.status !== 'ready') throw new Error('Expected a day.');
  await createRecordRepository(f.archive).put(
    'health_observation',
    calendarTestObservation,
  );
  const storage = createDailyReportStorage(f.archive);
  let clearGeneration: number | null = null;
  await f.archive.transaction(async tx => {
    clearGeneration = await readClearGeneration(tx);
  });
  await f.approve('analysis', extra?.meal === true);
  if (extra?.meal)
    await addMeal(f, 'synthetic-lunch', 'a', '2035-01-01T02:15:00.000Z');
  await f.add('1', [firstJPEG], 1, '2035-01-01T02:00:00.000Z');
  if (extra?.missingPhoto)
    await f.add('2', undefined, 1, '2035-01-01T03:00:00.000Z');
  const result = await runDailyReportWithSupplement({
    selected: f.selected,
    day: calendar.context,
    includesSystemCalendar: false,
    signal: f.photo.controller.signal,
    run: async supplement =>
      generateDailyReportWithCalendar(
        {
          clearGeneration,
          data: createLocalEvidenceData(f.archive),
          storage: {
            ...storage,
            save: async (...args) => {
              await late?.(f);
              return storage.save(...args);
            },
          },
          consent: { authorize: async () => 'authorized' },
          now: reportNow,
          createRunId: () => 'photo-boundary-run',
          resolveSelected: async () => selectedReportProvider(reportProvider()),
          deadlineContext: createDailyReportDeadlineContext(),
          ...(supplement ? { conversationSupplement: supplement } : {}),
        },
        calendarTestRequest(),
        calendar,
      ),
  });
  const loaded = await storage.lookup(calendar.context.identity);
  return {
    f,
    result,
    loaded: JSON.stringify(loaded),
    status: loaded.status,
    storage,
    identity: calendar.context.identity,
  };
}
