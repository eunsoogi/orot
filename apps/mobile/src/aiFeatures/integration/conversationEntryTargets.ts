import { reportTargetFailure } from '../../providers/reportTargetDiagnostic';
import type { RagConversationServiceDependencies } from './ragConversationServiceDependencies';
import type { ConversationEntryContext } from './conversationIntent';
import { resolveConversationEntryTarget } from './conversationVisitTarget';
import { prepareDailyReportConversationEvidence } from './dailyReportConversationEvidence';

/** Resolve explicit targets before provider work so neither can silently fall back. */
export async function resolveConversationTargets(input: {
  context?: ConversationEntryContext;
  loadLocalData: RagConversationServiceDependencies['loadLocalData'];
  resolveDailyReport: RagConversationServiceDependencies['resolveDailyReport'];
  registry: RagConversationServiceDependencies['registry'];
  signal: AbortSignal;
}) {
  const selected = input.context?.dailyReport;
  const report =
    selected && input.resolveDailyReport
      ? await prepareDailyReportConversationEvidence({
          report: selected,
          resolve: input.resolveDailyReport,
          registry: input.registry,
          loadLocalData: input.loadLocalData,
          signal: input.signal,
        })
      : undefined;
  if (selected && !report) {
    if (!input.resolveDailyReport)
      reportTargetFailure('report_target_resolver_missing');
    return { failure: 'generated_report_unavailable' as const };
  }
  const target = await resolveConversationEntryTarget(input);
  return { ...target, report };
}

/** Local evidence is retrieved through tools and explicitly selected targets. */
export async function emptyConversationSnapshot() {
  return { batch: { items: [], coverage: [], conflicts: [] }, chunks: [] };
}
