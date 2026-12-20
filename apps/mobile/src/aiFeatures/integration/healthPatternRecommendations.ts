import {
  DEFAULT_MULTI_AGENT_BUDGET,
  runMultiAgentWorkflow,
  type ExecutionConsentPort,
} from '@orot/agent-runtime';
import { analysisWorkflowBudget } from '../../agent/evidenceWorkflowBudget';
import { isSettingsOnlyExecutionConsent } from '../../agent/execution/settingsOnlyExecutionConsent';
import {
  eligibleHealthPatternPlans,
  type HealthPatternRecommendationSummary,
} from '../../healthEvidence/healthContext/healthPatternEligibility';
import { selectHealthPatternQuestions } from '../../healthEvidence/healthContext/healthPatternQuestionSelection';
import type { SuggestedHealthPatternPlan } from './healthPatternQuestionWording';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { operationRunId } from './featureRunIdentity';
import type { requireSelectedAi } from './provider';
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

/** Existing app-selected analysis graph, no detailed records, tools, or
 * checkpoints. A retained Settings grant can admit preparation without UI;
 * no newly displayed data or fallback provider ever follows a denial. */
export function createPatternRecommendations(
  consent: ExecutionConsentPort,
  selectedAi: (
    signal?: AbortSignal,
    isCurrent?: () => boolean,
    kind?: 'report' | 'report-membership',
  ) => Promise<ReturnType<typeof requireSelectedAi>>,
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
      const result = await runMultiAgentWorkflow(
        {
          ...task,
          execution: {
            operationRunId: operationRunId(),
            providerId: selected.provider.id,
            modelId: selected.modelId,
            recipient: selected.recipient,
            remoteProcessing: selected.remoteProcessing,
            // Same existing Health Summary settings purpose, narrower payload.
            consentScope: {
              purpose: 'symptom_summary',
              dataCategories: ['health_records'],
              policyVersion: 'local-records-v1',
            },
            allowedScope: { sourceKinds: ['personal_record'] },
            budget: {
              ...DEFAULT_MULTI_AGENT_BUDGET,
              contextProfile,
              contextWindowTokens,
              nativeContextAdmission,
              maxModelCalls: 1,
              maxPayloadBytes: 8 * 1024,
              maxOutputTokens: 384,
              timeoutMs: 15_000,
            },
          },
          provider: warmConversationProviderGuard(
            selected.provider,
            selectedCurrent,
            summaryCurrent,
          ),
          initialEvidence: { items: [], coverage: [], conflicts: [] },
          tools: [],
          revalidateEvidence: async references =>
            references.length === 0 &&
            selectedCurrent() &&
            (await summaryCurrent()),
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
