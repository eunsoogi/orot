import {
  DEFAULT_MULTI_AGENT_BUDGET,
  runMultiAgentWorkflow,
  type ExecutionConsentPort,
} from '@orot/agent-runtime';
import { isSettingsOnlyExecutionConsent } from '../../agent/execution/settingsOnlyExecutionConsent';
import {
  eligibleHealthPatternPlans,
  type HealthPatternRecommendationSummary,
} from '../../healthEvidence/healthContext/healthPatternEligibility';
import type { SuggestedHealthPatternPlan } from './healthPatternQuestionWording';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { operationRunId } from './featureRunIdentity';
import type { requireSelectedAi } from './provider';
import { patternRecommendationTask } from './healthPatternRecommendationTask';
import { createPreparedHealthPatternSummaries } from './preparedHealthPatternSummary';
import { warmConversationProviderGuard } from './warmConversationProviderGuard';

export interface HealthPatternRecommendationRequest {
  readonly summary: HealthPatternRecommendationSummary;
  readonly signal: AbortSignal;
  /** Same currently admitted summary owner and route, not a UI visibility bit. */
  readonly isCurrent: () => boolean;
}

const maxVisibleQuestions = 3;

/** Existing app-selected analysis graph, no detailed records, tools, or
 * checkpoints. A retained Settings grant can admit preparation without UI;
 * no newly displayed data or fallback provider ever follows a denial. */
export function createPatternRecommendations(
  consent: ExecutionConsentPort,
  selectedAi: () => Promise<ReturnType<typeof requireSelectedAi>>,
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
        ? eligibleHealthPatternPlans(summary).slice(0, maxVisibleQuestions)
        : [];
    try {
      if (summary.status !== 'ready' || !(await summaryCurrent())) return [];
      const task = patternRecommendationTask(summary);
      const selection = captureSelection();
      if (!task || !selection?.()) return await fallback();
      const selected = await selectedAi();
      const selectedCurrent = () =>
        ownerCurrent() &&
        selection() &&
        (selected.remoteProcessing
          ? isSettingsOnlyExecutionConsent(consent)
          : selected.onDeviceSelectionWitness?.isCurrent() === true);
      if (!selectedCurrent()) return await fallback();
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
      const initial = eligibleHealthPatternPlans(summary).slice(
        0,
        maxVisibleQuestions,
      );
      const shown = new Set(initial.map(plan => plan.id));
      const eligible = new Map(
        eligibleHealthPatternPlans(summary, result.value).map(plan => [
          plan.id,
          plan,
        ]),
      );
      // A model may add supported relationships, never erase the local menu.
      const additions = result.value.flatMap(proposal => {
        const canonical = eligible.get(proposal.id);
        if (!canonical || shown.has(canonical.id)) return [];
        shown.add(canonical.id);
        return [
          proposal.questionAst
            ? Object.freeze({ ...canonical, questionAst: proposal.questionAst })
            : canonical,
        ];
      });
      return [...initial, ...additions.slice(0, maxVisibleQuestions)];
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
