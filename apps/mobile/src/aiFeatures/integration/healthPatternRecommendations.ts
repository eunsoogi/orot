import {
  bindNativeReportContext,
  runMultiAgentWorkflow,
  type ExecutionConsentPort,
} from '@orot/agent-runtime';
import { selectedAppleReportContext } from './selectedAppleReportContext';
import { analysisWorkflowBudget } from '../../agent/evidenceWorkflowBudget';
import { evidenceConsentScope } from './evidenceConsentScope';
import { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import {
  healthPatternLocalDays,
  healthPatternTimeRange,
  type HealthPatternToolSource,
} from './healthPatternSharedTools';
import { bindScopedAppReadsWithResults } from './scopedAppReads';
import { isSettingsOnlyExecutionConsent } from '../../agent/execution/settingsOnlyExecutionConsent';
import {
  eligibleHealthPatternPlans,
  type HealthPatternRecommendationSummary,
} from '../../healthEvidence/healthContext/healthPatternEligibility';
import { selectHealthPatternQuestions } from '../../healthEvidence/healthContext/healthPatternQuestionSelection';
import type { SuggestedHealthPatternPlan } from './healthPatternQuestionWording';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { operationRunId } from './featureRunIdentity';
import type { PatternAiSelector } from './selectedHealthPatternTypes';
import { patternRecommendationTask } from './healthPatternRecommendationTask';
import { createPreparedHealthPatternSummaries } from './preparedHealthPatternSummary';
import { warmConversationProviderGuard } from './warmConversationProviderGuard';
import { apiOptionOwner } from '../../providers/apiKey/apiKeySelectionOptions';

export interface HealthPatternRecommendationRequest {
  readonly summary: HealthPatternRecommendationSummary;
  readonly signal: AbortSignal;
  /** Same currently admitted summary owner and route, not a UI visibility bit. */
  readonly isCurrent: () => boolean;
}

/** Existing app-selected analysis graph without checkpoints. The model gets
 * the shared tool list, bound to the selected period; the request itself
 * carries no detailed records. A retained Settings grant can admit
 * preparation without UI; no newly displayed data or fallback provider ever
 * follows a denial. */
export function createPatternRecommendations(
  consent: ExecutionConsentPort,
  selectedAi: PatternAiSelector,
  tools: HealthPatternToolSource,
  captureSelection = () => providerSelectionStore.liveWitness(),
  prepared = createPreparedHealthPatternSummaries(),
) {
  async function recommendHealthPatterns({
    summary,
    signal,
    isCurrent,
  }: HealthPatternRecommendationRequest): Promise<
    readonly SuggestedHealthPatternPlan[]
  > {
    const ownerCurrent = () => !signal.aborted && isCurrent() === true;
    const fallback = () =>
      ownerCurrent()
        ? selectHealthPatternQuestions(eligibleHealthPatternPlans(summary))
        : [];
    try {
      if (summary.status !== 'ready' || !ownerCurrent()) return [];
      const task = patternRecommendationTask(summary);
      const selection = captureSelection();
      if (!task || !selection?.()) return fallback();
      const selected = await selectedAi(
        signal,
        () => ownerCurrent() && selection(),
      );
      const account = apiOptionOwner(selected.option);
      const selectedCurrent = () =>
        ownerCurrent() &&
        selection() &&
        (selected.remoteProcessing
          ? isSettingsOnlyExecutionConsent(consent) &&
            account?.isCurrent() !== false
          : selected.onDeviceSelectionWitness?.isCurrent() === true);
      if (!selectedCurrent()) return fallback();
      const registry = new LocalEvidenceReferenceRegistry();
      const shared = await tools({ selected, registry });
      if (!selectedCurrent()) return fallback();
      const generatedArtifacts = shared.tools.some(
        tool => tool.sourceKind === 'generated_artifact',
      );
      const owner = {
        execution: {
          operationRunId: operationRunId(),
          providerId: selected.provider.id,
          modelId: selected.modelId,
          recipient: selected.recipient,
          remoteProcessing: selected.remoteProcessing,
          // The same Health Summary settings purpose the feature already uses.
          consentScope: evidenceConsentScope({
            purpose: 'symptom_summary',
            generatedArtifacts,
            external: false,
            publicWeb: false,
          }),
          allowedScope: {
            sourceKinds: [
              'personal_record' as const,
              'reviewed_memory' as const,
              ...(generatedArtifacts ? (['generated_artifact'] as const) : []),
            ],
            timeRange: healthPatternTimeRange(summary.window),
            localDays: healthPatternLocalDays(summary.window),
          },
          budget: analysisWorkflowBudget(selected.option),
        },
        provider: warmConversationProviderGuard(
          selected.provider,
          selectedCurrent,
        ),
        tools: shared.tools,
        declaredResultTools: shared.declaredResultTools,
      };
      const native = selectedAppleReportContext(selected);
      if (native) bindNativeReportContext(owner.execution, native);
      const result = await runMultiAgentWorkflow(
        {
          ...task,
          ...owner,
          initialEvidence: { items: [], coverage: [], conflicts: [] },
          ...bindScopedAppReadsWithResults(owner),
          consent,
        },
        { signal },
      );
      if (!selectedCurrent() || result.status !== 'result') return fallback();
      const local = eligibleHealthPatternPlans(summary);
      const proposals = new Map(result.value.map(plan => [plan.id, plan]));
      const preferred = new Set(proposals.keys());
      const ranked = eligibleHealthPatternPlans(
        summary,
        result.value,
        preferred,
      );
      return selectHealthPatternQuestions(local, ranked, preferred).map(
        plan => {
          const questionAst = proposals.get(plan.id)?.questionAst;
          return questionAst ? Object.freeze({ ...plan, questionAst }) : plan;
        },
      );
    } catch {
      return fallback();
    }
  }

  return {
    recommendHealthPatterns,
    readCommittedHealthPatternSummary:
      prepared.readCommittedHealthPatternSummary,
  };
}
