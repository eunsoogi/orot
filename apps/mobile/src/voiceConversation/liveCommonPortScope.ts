import type { LiveToolCall } from '@orot/agent-runtime';
import type { LanguageModelProvider } from '@orot/model-runtime';
import { EVIDENCE_WORKFLOW_BUDGET } from '../agent/evidenceWorkflowBudget';
import { evidenceConsentScope } from '../aiFeatures/integration/evidenceConsentScope';
import type { LiveCommonRegistration } from './nativeLiveCommonConversation';

/** The registered provider identity; it never generates model output. */
export function liveCommonProvider(
  registration: LiveCommonRegistration,
): LanguageModelProvider {
  return {
    kind: 'language-model',
    id: registration.providerId,
    displayName: 'Live Responses',
    capabilities: {
      inputTypes: ['text'],
      streaming: false,
      structuredOutput: false,
      toolCalling: true,
    },
    async generate() {
      throw new Error('Live tool graph does not generate model output.');
    },
  };
}

/** The exact consent scope of the registration's version. v3 stays the
 * health-only record scope; v4 adds reviewed memory and generated results,
 * which its local-artifacts-v1 transfer row covers. */
export function liveCommonExecution(registration: LiveCommonRegistration) {
  const v4 = registration.policy === 'common-tools-v4';
  const sourceKinds = v4
    ? (['personal_record', 'reviewed_memory', 'generated_artifact'] as const)
    : (['personal_record'] as const);
  return (call: LiveToolCall) => ({
    operationRunId: call.responseId,
    providerId: registration.providerId,
    modelId: registration.backendModel,
    recipient: registration.recipient,
    remoteProcessing: true,
    consentScope: evidenceConsentScope({
      purpose: 'record_conversation',
      generatedArtifacts: v4,
      external: false,
      publicWeb: false,
    }),
    allowedScope: { sourceKinds },
    budget: EVIDENCE_WORKFLOW_BUDGET,
  });
}
