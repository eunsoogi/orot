import * as calendar from '../../aiFeatures/integration/dailyReportSystemCalendar';
import * as artifactFreshness from '../conversationArtifactFreshness';
import * as dailyValidation from '../dailyReportArtifactValidation';
import * as evidenceFreshness from '../retainedEvidenceFreshness';
import * as recordFreshness from '../retainedRecordFreshness';
import * as periods from '../symptomSummaryPeriods';

const never = () => new Promise<never>(() => {});

/** Run a saved report display read while every content, evidence, record,
 * calendar and period check would never finish. A display that awaited any
 * of them could not resolve; one that resolves called none. */
export async function withoutSavedReportChecks<T>(work: () => Promise<T>) {
  const checks = [
    jest
      .spyOn(artifactFreshness, 'assertConversationArtifactCurrent')
      .mockImplementation(never),
    jest
      .spyOn(evidenceFreshness, 'assertRetainedEvidenceCurrent')
      .mockImplementation(never),
    jest
      .spyOn(recordFreshness, 'assertRetainedRecordsCurrent')
      .mockImplementation(never),
    jest.spyOn(periods, 'assertSummaryPeriodCurrent').mockImplementation(never),
    jest
      .spyOn(dailyValidation, 'validateDailyReportArtifact')
      .mockImplementation(never),
    jest
      .spyOn(calendar, 'acquireReportCalendarGuard')
      .mockImplementation(never),
  ];
  try {
    const result = await work();
    checks.forEach(check => expect(check).not.toHaveBeenCalled());
    return result;
  } finally {
    checks.forEach(check => check.mockRestore());
  }
}
