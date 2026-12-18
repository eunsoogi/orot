import type { DailyReportOutput, DailyReportSourceRecord } from '@orot/domain';
import type { AssessedClaim } from './dailyReportDayAssessment';

type Claim = DailyReportOutput['supportedContext'][number];

export type DailyReportHistoricalClaim = AssessedClaim & {
  materialComparison?: boolean;
  focusSourceReferences?: Claim['sourceReferences'];
  focusText?: string;
  concept?: string;
  routineObservation?: true;
};

/** A documented active symptom from this snapshot day should not wait behind
 * descriptive personal comparisons. Prior-only symptoms remain visible at
 * their original priority; reviewed guidance and dose exceptions are applied
 * ahead of this list by the shared composer. */
export function dailyReportPrimaryChanges(
  sources: readonly DailyReportSourceRecord[],
  sleepConflicts: readonly AssessedClaim[],
  history: readonly DailyReportHistoricalClaim[],
  observed: readonly AssessedClaim[],
): AssessedClaim[] {
  const currentSymptomIds = new Set(
    sources.flatMap(source =>
      source.source === 'symptom_entry' && source.contextRole === undefined
        ? [source.recordId]
        : [],
    ),
  );
  const current: AssessedClaim[] = [];
  const other: AssessedClaim[] = [];
  for (const claim of observed) {
    const sameDaySymptom = claim.sourceReferences.some(
      ref =>
        ref.source === 'symptom_entry' && currentSymptomIds.has(ref.recordId),
    );
    (sameDaySymptom ? current : other).push(claim);
  }
  return [
    ...sleepConflicts,
    ...current,
    ...history.flatMap(item =>
      item.materialComparison && item.focusText
        ? [
            {
              text: item.focusText,
              sourceReferences:
                item.focusSourceReferences ?? item.sourceReferences,
              followUpText: item.followUpText,
              comparisonConcept: item.comparisonConcept,
            },
          ]
        : [],
    ),
    ...other,
  ];
}
