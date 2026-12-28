import {
  providerFailure,
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { createRagConversationService } from '../ragConversationService';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import type { AiFeatureLocalData } from '../localData';
import type { publicEvidenceFixture } from './publicWebEvidenceTestSupport';
import { runRagConversationTurn } from '../../../ragConversation/service';

/** Start a new graph and registry for each request. The synthetic transport
 * stops at the first result so tests can inspect exactly what was sent. */
export function heartRateTransport(
  data: AiFeatureLocalData,
  fake: ReturnType<typeof publicEvidenceFixture>,
  window: Record<string, string>,
  numeric?: string,
) {
  const generate = jest.fn(async (request: LanguageModelRequest) => {
    if (generate.mock.calls.length === 1) {
      expect(JSON.stringify(request)).not.toContain('meanBpm');
      return providerSuccess({
        text: '',
        finishReason: 'tool_calls' as const,
        toolCalls: [
          {
            id: 'heart-rate-read',
            name: 'local-health-context',
            arguments: { window, ...(numeric && { numeric }) },
          },
        ],
      });
    }
    // The fake transport records the request; it never calls a provider.
    return providerFailure({
      code: 'provider_unavailable',
      message: 'Synthetic transport stop.',
      retryable: false,
    });
  });
  const provider = {
    ...fake.selected.provider,
    searchPublicWeb: undefined,
    generate,
    capabilities: {
      ...fake.selected.provider.capabilities,
      toolCalling: true,
      streaming: false,
      structuredOutput: false,
    },
  };
  const external = jest.fn(async () => {
    throw new Error('Unexpected public query.');
  });
  const send = createRagConversationService({
    consent: fake.consent,
    queryConsent: { authorize: async () => 'denied' },
    externalEvidence: { search: external },
    loadLocalData: async () => data,
    selectedAi: async () => ({
      ...fake.selected,
      provider,
      option: { ...fake.selected.option, provider },
    }),
    registry: new LocalEvidenceReferenceRegistry(),
    ragRunner: runRagConversationTurn,
  });
  return { send, generate, external };
}
