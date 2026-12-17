import {
  ANALYSIS_CONTEXT_TOKENS,
  analysisContextWindow,
  withAuditedLocalStagedCompletion,
  type EvidenceBatch,
  type MultiAgentWorkflowOptions,
  type TaskResponderInput,
} from '@orot/agent-runtime';
import { nativeContextTokenCounter } from '@orot/model-runtime';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import {
  conversationIntentRequests,
  directOverviewVisitRequestText,
} from '../../aiFeatures/integration/conversationIntent';
import {
  hasKnownVisitRepeat,
  provesKnownVisitRead,
} from './directVisitToolSeed';
import {
  visitSeedMode,
  withOverviewRecordGuidance,
} from './overviewVisitRecordGuidance';
import type { VisitQuestionTaskResult } from './taskContract';

/** Called only after the direct Overview owner freshly validates this exact
 * protected prefetch. A selected native 8K option does not itself authorize a
 * read, and local preparation cannot opt a running optional call into staging. */
export function ownedDirectOverviewVisitTask(
  options: MultiAgentWorkflowOptions<VisitQuestionTaskResult>,
  seed: EvidenceBatch,
  signal: AbortSignal,
  resuming: boolean,
  onlyPassiveDiscovery: boolean,
) {
  const { execution, provider, tools } = options;
  const { budget, consentScope } = execution;
  const task = withOverviewRecordGuidance(options.task, seed, () =>
    hasKnownVisitRepeat(tools),
  );
  const hasSufficientEvidence = (input: TaskResponderInput) =>
    !signal.aborted && visitSeedMode(input, seed) === 'complete';

  if (
    resuming ||
    options.checkpointer ||
    execution.remoteProcessing ||
    execution.recipient !== 'on-device' ||
    execution.providerId !== APPLE_PROVIDER_ID ||
    provider.id !== APPLE_PROVIDER_ID ||
    provider.capabilities.processing !== 'on-device' ||
    provider.capabilities.structuredOutput !== true ||
    provider.capabilities.toolCalling !== true ||
    budget.contextProfile !== 'analysis_8k' ||
    budget.contextWindowTokens !== ANALYSIS_CONTEXT_TOKENS ||
    analysisContextWindow(
      provider.capabilities.contextWindowTokens,
      budget.contextWindowTokens,
    ) !== ANALYSIS_CONTEXT_TOKENS ||
    budget.nativeContextAdmission !== true ||
    consentScope?.purpose !== 'visit_questions' ||
    !consentScope.dataCategories.includes('health_records') ||
    !execution.allowedScope.sourceKinds.includes('personal_record') ||
    !nativeContextTokenCounter(provider) ||
    typeof provider.retireToolCallback !== 'function' ||
    !hasSufficientEvidence({ request: options.request, evidence: seed })
  )
    return task;

  // Bind the decorated task itself: the common runtime owns initial-stage,
  // single-tool and native retirement authority. Neither app witness is a
  // fallback request or permission to synthesize a result.
  // This comparison is reached only through the existing fresh direct owner.
  // Edited requests and any narrower or attachment-backed scope keep their reads.
  const generalOverview =
    options.request ===
      directOverviewVisitRequestText(
        conversationIntentRequests['visit-questions'],
      ) &&
    !execution.allowedScope.sourceIds &&
    !execution.allowedScope.timeRange &&
    onlyPassiveDiscovery &&
    !consentScope.dataCategories.includes('meal_records');
  return withAuditedLocalStagedCompletion(task, {
    provider,
    ...(generalOverview ? { attemptFromOwnedInitialSeed: true } : {}),
    hasSufficientEvidence,
    provesKnownRead: current =>
      !signal.aborted &&
      current.operationRunId === execution.operationRunId &&
      provesKnownVisitRead(tools, current),
  });
}
