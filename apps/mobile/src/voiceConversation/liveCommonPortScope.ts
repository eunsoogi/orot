import {
  coversLiveSearchResults,
  liveResponsesSearchResultPermission,
} from '../voiceSettings/liveResponsesSettingsIdentity';
import { publicSearchToolDefinitions } from '../aiFeatures/integration/publicSearchToolDefinitions';
import { searchGatedLiveConversationTools } from './liveConversationToolPolicy';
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

/** The exact consent scope of the registration's version. Every version lists
 * the same reads, so the local graph names every kind they return. What leaves
 * the device stays with the version: v3 sends health records only, and v4 adds
 * reviewed memory and generated results, which its local-artifacts-v1 transfer
 * row covers. */
export function liveCommonExecution(
  registration: LiveCommonRegistration,
  forResult = false,
) {
  const hasReads = registration.policy !== 'common-tools-v3';
  const hasSearch =
    coversLiveSearchResults(registration.policy) &&
    registration.tools.some(tool =>
      searchGatedLiveConversationTools.some(id => id === tool.name),
    );
  return (call: LiveToolCall) => {
    const searchResult =
      forResult &&
      hasSearch &&
      searchGatedLiveConversationTools.some(id => id === call.name);
    const sourceKinds = searchResult
      ? (['external_medical'] as const)
      : !forResult && hasSearch
        ? ([
            'personal_record',
            'reviewed_memory',
            'generated_artifact',
            'external_medical',
          ] as const)
        : hasReads || !forResult
          ? ([
              'personal_record',
              'reviewed_memory',
              'generated_artifact',
            ] as const)
          : (['personal_record'] as const);
    return {
      operationRunId: call.responseId,
      providerId: registration.providerId,
      modelId: registration.backendModel,
      recipient: registration.recipient,
      remoteProcessing: true,
      consentScope: searchResult
        ? {
            ...liveResponsesSearchResultPermission,
            dataCategories: [
              call.name === publicSearchToolDefinitions[0].id
                ? 'public_web_results'
                : 'medical_literature',
            ],
          }
        : evidenceConsentScope({
            purpose: 'record_conversation',
            generatedArtifacts: hasReads,
            external: false,
            publicWeb: false,
          }),
      allowedScope: { sourceKinds },
      budget: EVIDENCE_WORKFLOW_BUDGET,
    };
  };
}
