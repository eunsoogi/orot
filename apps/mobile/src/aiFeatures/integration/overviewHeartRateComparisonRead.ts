import { localQueryTimestampKey } from '@orot/storage';
import { bindLocalEncounterProtection } from '../../encounterReview/localEncounterProtection';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { overviewMetricWindow } from '../../routes/overview/overviewMetricWindow';
import type { ConversationHeartRateRequest } from './conversationHeartRateRequest';
import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { registerOverviewStepChangeEvidence } from './overviewStepChangeEvidence';
import { overviewHeartRateComparisonView } from './overviewStepChangeFact';

/** Keep the approval's clock and native generation through the final send.
 * The two complete calendar weeks exclude today, but today's partial
 * samples can affect Overview's sensor ranking. Require the enclosing civil
 * day so an approved proposal stays valid as the clock advances within it. */
export async function admitOverviewHeartRateComparison(
  scope: ConversationHeartRateRequest,
  read: AiFeatureLocalData['readOverviewStepChangeSource'],
  current: () => boolean,
) {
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
  const native = bindLocalEncounterProtection(conversationExecutionNative());
  if (!native) return;
  const live = () =>
    current() && overviewMetricWindow(asOf).timeZone === chart.timeZone;
  const confirm = async () =>
    live() && (await native.protectedDataAvailable()) === true && live();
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
        registerOverviewStepChangeEvidence(registry, selected);
    },
  };
}
