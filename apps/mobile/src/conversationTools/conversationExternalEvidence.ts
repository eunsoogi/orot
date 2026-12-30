import type {
  ExecutionConsentPort,
  ExternalMedicalQueryConsentPort,
} from '@orot/agent-runtime';
import type { EuropePmcMedicalEvidenceService } from '../externalMedicalEvidence/europePmc';
import type { requireSelectedAi } from '../aiFeatures/integration/provider';
import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import type { ConversationToolContext } from './conversationToolContext';
import type { createResearchInputTracker } from '../aiFeatures/integration/researchInputTracker';
import {
  createSelectedExternalEvidence,
  type SelectedExternalEvidenceSnapshot,
} from '../aiFeatures/integration/selectedExternalEvidence';
import { apiKeyProviderDescriptor } from '../providers/apiKey/apiKeyProviderRegistry';
import { retainLiteratureResults } from '../aiFeatures/integration/researchRetention';
/** Share the conversation's consent and retention boundaries with literature tools. */
export function conversationExternalEvidence(input: {
  selected: ReturnType<typeof requireSelectedAi>;
  consent: ExecutionConsentPort;
  queryConsent: ExternalMedicalQueryConsentPort;
  externalEvidence: EuropePmcMedicalEvidenceService;
  loadLocalData: () => Promise<AiFeatureLocalData>;
  observer?: ConversationToolContext;
  researchInputs: ReturnType<typeof createResearchInputTracker>;
  restored?: SelectedExternalEvidenceSnapshot;
  optionalReportLiterature?: boolean;
}) {
  const {
    selected,
    consent,
    queryConsent,
    externalEvidence,
    loadLocalData,
    observer,
    researchInputs,
  } = input;
  const provider = selected.provider;
  // Scope the explanation to this turn. A failed search must never disconnect
  // the language provider or suppress another recipient's search.
  const keySearch = !!apiKeyProviderDescriptor(provider.id)?.wire.search;
  let keySearchUnavailable = false;
  const external = createSelectedExternalEvidence({
    selected:
      keySearch && provider.searchPublicWeb
        ? {
            ...selected,
            provider: {
              ...provider,
              async searchPublicWeb(request, options) {
                const result = await provider.searchPublicWeb!(
                  request,
                  options,
                );
                keySearchUnavailable =
                  !result.ok && result.error.code === 'unsupported_capability';
                return result;
              },
            },
          }
        : selected,
    consent,
    recoverUnavailable: true,
    ...(input.optionalReportLiterature
      ? { retainLiteratureUnavailable: true as const }
      : {}),
    restored: input.restored,
    literature: retainLiteratureResults(
      externalEvidence,
      loadLocalData,
      'record_conversation',
      observer?.retentionSession,
      researchInputs.recordResearch,
      { providerId: selected.provider.id, modelId: selected.modelId },
    ),
    literatureConsent: queryConsent,
    loadData: loadLocalData,
    originFeature: 'record_conversation',
    retentionSession: observer?.retentionSession,
    captureResearchInputs: researchInputs.capture,
    onResearchRetained: researchInputs.recordResearch,
  });
  // The separate generated-report feature still uses its private preflight port.
  // Conversation transports receive only the uniform declared capabilities.
  return {
    tools: observer?.memoryCommand ? [] : external.tools,
    snapshot: external.snapshot,
    validates: external.validates,
    usesPublicWeb: external.usesPublicWeb,
    get keySearchUnavailable() {
      return keySearchUnavailable;
    },
  };
}
