import { Platform } from 'react-native';
import { localQueryTimestampKey } from '@orot/storage';
import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import { overviewMetricWindow } from '../../routes/overview/overviewMetricWindow';
import type { HealthContextHeartRatePeriod } from '../../conversationTools/healthContextHeartRate';
import type { AiFeatureLocalData } from './localData';
import { openAnswerRecords } from './openAnswerSource';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { registerOverviewStepChangeEvidence } from './overviewStepChangeEvidence';
import { overviewHeartRateComparisonView } from './overviewStepChangeFact';

/** Keep the request's clock and native generation through the final send.
 * The two complete calendar weeks exclude today, but today's partial
 * samples can affect Overview's sensor ranking. Require the enclosing civil
 * day so a requested window stays valid as the clock advances within it. */
export async function admitOverviewHeartRateComparison(
  scope: HealthContextHeartRatePeriod,
  data: AiFeatureLocalData,
  current: () => boolean,
) {
  const read = data.readOverviewStepChangeSource;
  if (scope.category !== 'ordinary_average' || !read || !current()) return;
  const asOf = new Date();
  const chart = overviewMetricWindow(asOf);
  const nextDay = new Date(asOf);
  nextDay.setHours(0, 0, 0, 0);
  nextDay.setDate(nextDay.getDate() + 1);
  if (
    localQueryTimestampKey(scope.fromInclusive) >
      localQueryTimestampKey(chart.fromInclusive) ||
    localQueryTimestampKey(scope.toExclusive) <
      localQueryTimestampKey(nextDay.toISOString())
  )
    return;
  if (Platform.OS !== 'ios') return;
  const confirmProtection = bindLocalProtectedDataGeneration();
  if (!confirmProtection) return;
  const live = () =>
    current() && overviewMetricWindow(asOf).timeZone === chart.timeZone;
  const confirm = async () =>
    live() && (await confirmProtection()) === true && live();
  if (!(await confirm())) return;
  return {
    confirm,
    async read(signal: AbortSignal) {
      if (signal.aborted || !(await confirm())) return;
      const selected = await read(
        signal,
        live,
        overviewHeartRateComparisonView,
        asOf,
      );
      if (
        !selected ||
        selected.retained.kind !== overviewHeartRateComparisonView ||
        selected.retained.asOf !== chart.toExclusive ||
        selected.sourceWindow.fromInclusive !== chart.fromInclusive ||
        selected.sourceWindow.timeZone !== chart.timeZone ||
        signal.aborted ||
        !(await confirm())
      )
        return;
      return (registry: LocalEvidenceReferenceRegistry) =>
        registerOverviewStepChangeEvidence(
          registry,
          selected,
          openAnswerRecords(data),
        );
    },
  };
}
