import type { DailyReportOutput } from '@orot/domain';

type Report = Pick<DailyReportOutput, 'observations' | 'supportedContext'>;
export type DailyReportSourceAvailability = boolean | 'verify-supplemental';

/** Ordinary citations keep their launcher. Photo and meal prose alone never
 * grants a source action: only the owned resolver may prove a current link. */
export function dailyReportSourceAvailability(
  report: Report,
): DailyReportSourceAvailability {
  let supplemental = false;
  for (const claims of [report.observations, report.supportedContext]) {
    for (const claim of claims) {
      if (!Array.isArray(claim?.sourceReferences)) continue;
      for (const ref of claim.sourceReferences) {
        if (ref?.source === 'conversation_image' || ref?.source === 'meal')
          supplemental = true;
        else if (ref?.source && ref.source !== 'daily_notice') return true;
      }
    }
  }
  return supplemental ? 'verify-supplemental' : false;
}

export function hasDailyReportCitations(report: Report) {
  return dailyReportSourceAvailability(report) === true;
}
