import * as calendar from '../../aiFeatures/integration/dailyReportSystemCalendar';
import * as artifactFreshness from '../conversationArtifactFreshness';
import * as dailyValidation from '../dailyReportArtifactValidation';
import * as evidenceFreshness from '../retainedEvidenceFreshness';
import * as recordFreshness from '../retainedRecordFreshness';
import * as periods from '../symptomSummaryPeriods';
import * as completion from '../dailyReportValidation';
import * as lineage from '../dailyReportLineage';
import * as summarySources from '../../aiFeatures/integration/symptomSummarySources';
import * as retained from '../../aiFeatures/integration/restoreRetainedSources';
import * as review from '../../aiFeatures/integration/summaryContentReview';

const never = () => new Promise<never>(() => {});

/** Run a saved report display read while every content, evidence, record,
 * calendar, period, lineage, restore and review check would never finish or
 * throws. A display that awaited any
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
    jest.spyOn(calendar, 'openReportCalendarGuard').mockImplementation(never),
    // Generated content, citation range and lineage were validated at save.
    jest
      .spyOn(completion, 'validateDailyReportCompletion')
      .mockImplementation(() => {
        throw new Error('Saved report display validated its content.');
      }),
    jest.spyOn(lineage, 'parseDailyReportLineage').mockImplementation(() => {
      throw new Error('Saved report display compared its lineage.');
    }),
    // Saved evidence is shown as stored, never restored or reviewed.
    jest
      .spyOn(summarySources, 'restoreSymptomSummary')
      .mockImplementation(never),
    jest.spyOn(retained, 'restoreRetainedSources').mockImplementation(never),
    jest.spyOn(review, 'summaryContentReviewIssues').mockImplementation(() => {
      throw new Error('Saved report display reviewed its content.');
    }),
  ];
  try {
    const result = await work();
    checks.forEach(check => expect(check).not.toHaveBeenCalled());
    return result;
  } finally {
    checks.forEach(check => check.mockRestore());
  }
}
