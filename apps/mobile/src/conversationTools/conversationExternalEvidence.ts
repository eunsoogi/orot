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
  owner?: () => Promise<boolean>;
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
    owner: recoveredOwnerIsCurrent,
  } = input;
  // An omitted history can leave no references, but never releases the recovered
  // owner's fence at optional network dispatches.
  const checkOwner = async (signal?: AbortSignal) => {
    if (
      signal?.aborted ||
      !(await recoveredOwnerIsCurrent?.()) ||
      signal?.aborted
    )
      throw new Error('Conversation research owner is no longer current.');
  };
  const provider = selected.provider;
  // Scope the explanation to this turn. A failed search must never disconnect
  // the language provider or suppress another recipient's search.
  const keySearch = !!apiKeyProviderDescriptor(provider.id)?.wire.search;
  let keySearchUnavailable = false;
  const external = createSelectedExternalEvidence({
    selected:
      (keySearch || recoveredOwnerIsCurrent) && provider.searchPublicWeb
        ? {
            ...selected,
            provider: {
              ...provider,
              async searchPublicWeb(request, options) {
                if (recoveredOwnerIsCurrent) await checkOwner(options?.signal);
                const result = await provider.searchPublicWeb!(
                  request,
                  options,
                );
                keySearchUnavailable =
                  keySearch &&
                  !result.ok &&
                  result.error.code === 'unsupported_capability';
                return result;
              },
            },
          }
        : selected,
    consent,
    recoverUnavailable: true,
    ...(input.optionalReportLiterature &&
    (observer?.inputOrigin === 'shortcut' || input.restored)
      ? { retainLiteratureUnavailable: true as const }
      : {}),
    restored: input.restored,
    literature: retainLiteratureResults(
      recoveredOwnerIsCurrent
        ? {
            ...externalEvidence,
            async search(query, options) {
              await checkOwner(options.signal);
              return externalEvidence.search(query, options);
            },
          }
        : externalEvidence,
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
    validateResearchInputs: researchInputs.revalidate,
    onResearchRetained: researchInputs.recordResearch,
  });
  // The separate generated-report feature still uses its private preflight port.
  // Conversation transports receive only the uniform declared capabilities.
  return {
    tools:
      observer?.protectedLocalInput || observer?.memoryCommand
        ? []
        : external.tools,
    snapshot: external.snapshot,
    validates: external.validates,
    usesPublicWeb: external.usesPublicWeb,
    get keySearchUnavailable() {
      return keySearchUnavailable;
    },
  };
}
