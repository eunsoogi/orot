import type { DailyReportSourceCoverage } from '@orot/domain';

import { dailyReportPrimarySourceKinds } from '../../healthEvidence/healthContext/dailyReportPrimarySources';

const daySources = dailyReportPrimarySourceKinds;

const localSourceNames = new Set([
  ...daySources,
  'medical_document',
  'recording_transcript',
]);

/** Completeness here concerns a successful protected local scan, never whether
 * HealthKit, other devices, or external sources have also been checked. */
export function dailyReportLocalEligibility(
  count: number,
  coverage: readonly DailyReportSourceCoverage[],
  scannedDay: boolean,
): boolean | undefined {
  if (!scannedDay) return undefined;
  if (count > 0) return true;
  if (
    ![...daySources].every(source =>
      coverage.some(item => item.source === source),
    )
  )
    return undefined;
  const incomplete = coverage.some(item => {
    if (!localSourceNames.has(item.source)) return false;
    if (item.status === 'unknown') {
      // The day snapshot recorded a successful local query but makes no
      // assertion about sync; these are distinct from unknown local reads.
      return !item.limitationCodes.includes('source_sync_unknown');
    }
    return ['partial', 'stale', 'failed'].includes(item.status);
  });
  return incomplete ? undefined : false;
}
