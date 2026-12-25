import {
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import {
  generatedSaveDeclarations,
  type GeneratedSaveToolId,
} from '../../../conversationTools/generatedSaveDeclarations';
import { runRagConversationTurn } from '../../../ragConversation/service';
import type { StoredSaveOriginal } from '../../../storage/testSupport/storedSaveOriginals';
import { createConversationSummaryIntegration } from '../conversationSummaryIntegration';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createRagConversationService } from '../ragConversationService';
import { apple, localData } from './featureServiceFixtures';

/** The shipping integration and service over one stored original, with a
 * synthetic model that only names the save and its opaque target. */
export function generatedSaveTurn(input: {
  readonly tool: GeneratedSaveToolId;
  readonly providerId: string;
  readonly storage: StoredSaveOriginal['storage'];
  /** Runs each time the model is asked to save. */
  readonly onAsk: () => void;
}) {
  const { tool, providerId, storage } = input;
  const target = generatedSaveDeclarations.find(d => d.name === tool)!
    .parameters.properties.target.enum[0];
  const model = { providerId, modelId: apple.modelId };
  const onDevice = providerId === apple.provider.id;
  const consent = { authorize: async () => 'authorized' as const };
  const registry = new LocalEvidenceReferenceRegistry();
  const provider = {
    ...apple.provider,
    id: providerId,
    capabilities: {
      ...apple.provider.capabilities,
      streaming: false,
      toolCalling: true,
    },
    generate: async (sent: LanguageModelRequest) => {
      // Before a reopened summary is saved, the app asks which part is meant.
      const asked = sent.tools?.find(item => item.name.startsWith('classify-'));
      if (asked)
        return providerSuccess({
          text: '',
          finishReason: 'tool_calls' as const,
          toolCalls: [
            {
              id: 'choice',
              name: asked.name,
              arguments: { intent: 'whole-summary' },
            },
          ],
        });
      input.onAsk();
      return providerSuccess({
        text: 'Untrusted provider prose.',
        finishReason: 'tool_calls' as const,
        toolCalls: [{ id: 'save-call', name: tool, arguments: { target } }],
      });
    },
  };
  const selectedAi = async () => ({
    status: 'ready' as const,
    selection: model,
    option: {
      ...apple,
      provider,
      contextWindowTokens: undefined,
      privacyBoundary: onDevice
        ? ('on-device' as const)
        : ('selected-context-remote' as const),
    },
    provider,
    modelId: apple.modelId,
    recipient: 'Synthetic service',
    remoteProcessing: !onDevice,
  });
  const loadLocalData = async () => ({
    ...localData([]).data,
    openConversationArtifactStorage: async () => storage,
  });
  let runs = 0;
  const { sendRagMessage } = createConversationSummaryIntegration({
    consent,
    dependencies: {},
    loadData: loadLocalData,
    selectedAi,
    registry,
    loadSavedVisitQuestions: jest.fn(),
    sendRagMessage: createRagConversationService({
      selectedAi,
      consent,
      queryConsent: consent,
      externalEvidence: { search: jest.fn() },
      registry,
      loadLocalData,
      createOperationRunId: () => `synthetic-moment-save-${++runs}`,
      ragRunner: runRagConversationTurn,
    }),
  });
  return { model, sendRagMessage };
}
