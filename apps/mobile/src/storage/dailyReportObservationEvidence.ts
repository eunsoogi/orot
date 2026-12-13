import type { DailyReportOutput } from '@orot/domain';
import { isDailyReportActivityMarker } from '../aiFeatures/integration/dailyReportEmptyActivity';
import { t } from '../i18n';

type Claim = DailyReportOutput['supportedContext'][number];

// Reuse only app-authored measurements tied to the interpretation's sources.
// Never let a model's own sentence establish that a lookup succeeded.
export function observationEvidence(report: DailyReportOutput, claim: Claim) {
  const emptyWorkout = report.coverage.some(
    item =>
      item.source === 'local_workout_records' &&
      isDailyReportActivityMarker(item),
  );
  const measured = report.supportedContext.filter(
    item =>
      item.section !== 'model' &&
      item.sourceReferences.length > 0 &&
      item.sourceReferences.every(ref =>
        claim.sourceReferences.some(
          citation =>
            citation.source === ref.source &&
            citation.recordId === ref.recordId,
        ),
      ),
  );
  const sleep = measured.filter(item =>
    /기록된 수면 시간은 \d+시간 \d+분/u.test(item.text),
  );
  return {
    emptyWorkout,
    hasSleep: sleep.length > 0,
    matchesSleep(previous: string) {
      const value =
        /수면(?:\s*시간)?(?:은|이)?\s*(\d+)\s*시간(?:\s*(\d+)\s*분)?/u.exec(
          previous,
        );
      if (!value) return false;
      const duration = t('dailyReport.sleep.duration', {
        hours: Number(value[1]),
        minutes: Number(value[2] ?? 0),
      });
      return sleep.some(item => item.text.includes(duration));
    },
  };
}
export type ObservationEvidence = ReturnType<typeof observationEvidence>;

const missingActivity =
  /(?:운동|활동)\s*(?:여부|시간)(?:는|은|을|를)?\s*(?:(?:알|확인할)\s*수\s*없|(?:장담|단정|확인)하기\s*어려)/u;
// These predicates concern whether the activity occurred. Uncertainty about
// what a measured result means belongs to the evidence-based interpretation.
const activityOccurrence =
  /(운동|활동|수면)(?:을|를)?\s*(?:(?:했|하였|하지\s*않았)(?:는지(?:는|를)?|을지(?:도)?|을(?=\s*(?:수|가능성)))|(?:한|하지\s*않은)\s*(?:건지|것인지))/u;
// Match the subject of the occurrence predicate, even if another activity
// is mentioned earlier. Both comma-separated and intact clauses use this rule.
export function hasOccurrenceEvidence(
  clause: string,
  evidence: ObservationEvidence,
) {
  const subject = activityOccurrence.exec(clause)?.[1];
  if (!subject) return false;
  return subject === '수면' ? evidence.hasSleep : evidence.emptyWorkout;
}

export const uncertainOccurrence =
  /(?:알|확인할|판단할)\s*수\s*없|(?:알기|확인하기|판단하기|장담하기|단정하기)\s*어려|(?:몰라|몰랐|모르|모릅니)|을\s*(?:수\s*있|가능성)/u;
const missingRecords =
  /(?:누락|빠졌|빠질|기록되지\s*않|(?:동기화|집계)(?:가|되지)?\s*않|넘어오지\s*않).*(?:가능성|(?:했|됐|었|았|일|을|질|있을)\s*수\s*있|지도\s*(?:몰|모르))/u;
const workoutDenial =
  /(?:운동|활동)(?:을|를)?\s*(?:하지\s*않았|안\s*했)다는\s*(?:뜻|의미)은?\s*아니/u;
const sleepDenial = /수면\s*시간(?:은|을)?\s*(?:알|확인할)\s*수\s*없/u;
export const isCaveat = (clause: string, evidence: ObservationEvidence) =>
  (evidence.emptyWorkout && workoutDenial.test(clause)) ||
  (evidence.hasSleep && sleepDenial.test(clause)) ||
  (evidence.emptyWorkout && missingActivity.test(clause)) ||
  missingRecords.test(clause) ||
  (hasOccurrenceEvidence(clause, evidence) && uncertainOccurrence.test(clause));
