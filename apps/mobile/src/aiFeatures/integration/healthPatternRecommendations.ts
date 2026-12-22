import {
  DEFAULT_MULTI_AGENT_BUDGET,
  runMultiAgentWorkflow,
  type ExecutionConsentPort,
} from '@orot/agent-runtime';
import { analysisWorkflowBudget } from '../../agent/evidenceWorkflowBudget';
import { evidenceConsentScope } from './evidenceConsentScope';
import { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import {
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
    const summaryCurrent = async () =>
      ownerCurrent() &&
      (await prepared.confirmPreparedHealthPatternSummary(summary)) &&
      ownerCurrent();
    const fallback = async () =>
      (await summaryCurrent())
        ? selectHealthPatternQuestions(eligibleHealthPatternPlans(summary))
        : [];
    try {
      if (summary.status !== 'ready' || !(await summaryCurrent())) return [];
      const task = patternRecommendationTask(summary);
      const selection = captureSelection();
      if (!task || !selection?.()) return await fallback();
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
      if (!selectedCurrent()) return await fallback();
      const { contextProfile, contextWindowTokens, nativeContextAdmission } =
        analysisWorkflowBudget(selected.option);
      const registry = new LocalEvidenceReferenceRegistry();
      const shared = await tools({ selected, registry });
      if (!selectedCurrent()) return await fallback();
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
          },
          budget: {
            ...DEFAULT_MULTI_AGENT_BUDGET,
            contextProfile,
            contextWindowTokens,
            nativeContextAdmission,
            // A tool call, its result and the final proposal.
            maxModelCalls: 3,
            // One bounded tool result page beside the small proposal.
            maxPayloadBytes: 16 * 1024,
            // The context window bounds a request that carries the full list.
            maxModelRequestBytes: null,
            maxOutputTokens: 384,
            timeoutMs: 15_000,
          },
        },
        provider: warmConversationProviderGuard(
          selected.provider,
          selectedCurrent,
          summaryCurrent,
        ),
        tools: shared.tools,
        declaredResultTools: shared.declaredResultTools,
        revalidateEvidence: async (
          references: Parameters<typeof registry.revalidateEvidence>[0],
          revalidationSignal: AbortSignal,
        ) =>
          selectedCurrent() &&
          (await summaryCurrent()) &&
          (references.length === 0 ||
            (await registry.revalidateEvidence(
              references,
              revalidationSignal,
            ))) &&
          selectedCurrent(),
      };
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
      if (!selectedCurrent() || result.status !== 'result')
        return await fallback();
      if (!(await summaryCurrent()) || !selectedCurrent()) return [];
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
      try {
        return await fallback();
      } catch {
        return [];
      }
    }
  }

  return {
    recommendHealthPatterns,
    readCommittedHealthPatternSummary:
      prepared.readCommittedHealthPatternSummary,
  };
}
