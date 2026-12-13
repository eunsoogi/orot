import { captureNativeConversationSelectionWitness } from '../conversationNativeSelectionWitness';
import { apiKeyCredentialStore } from '../../../providers/apiKey/apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import {
  syntheticAnthropicKey,
  syntheticGeminiKey,
} from '../../../providers/apiKey/testSupport/syntheticApiHttp';
import { providerSelectionStore } from '../../../providers/selection/keychainSelectionStore';

export const urgentApiTemplateAdapters = ['claude', 'gemini'] as const;

/** Real stock resolver and wire adapter, with only device credentials and the
 * HTTP endpoint replaced. The urgent turn must never send a template POST. */
export function stockApiUrgentTemplateTransport(
  adapter: (typeof urgentApiTemplateAdapters)[number],
) {
  const claude = adapter === 'claude';
  const providerId = claude ? 'anthropic-api' : 'gemini-api';
  const modelId = claude ? 'claude-synthetic' : 'gemini-synthetic';
  const key = claude ? syntheticAnthropicKey : syntheticGeminiKey;
  const descriptor = apiKeyProviderDescriptor(providerId);
  if (!descriptor) throw new Error('Missing stock API test descriptor.');
  const epoch = 'a'.repeat(64);
  const credentials = apiKeyCredentialStore(descriptor);
  jest.spyOn(credentials, 'consentCredential').mockResolvedValue({
    epoch,
    isCurrent: () => true,
    subscribe: () => () => {},
  });
  jest
    .spyOn(credentials, 'requestKey')
    .mockImplementation(async expected => (expected === epoch ? key : null));
  jest
    .spyOn(providerSelectionStore, 'load')
    .mockResolvedValue({ providerId, modelId });

  const proposals: unknown[] = [];
  let catalogReads = 0;
  const fetchHttp = jest
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (resource, init) => {
      if (init?.method !== 'GET') {
        proposals.push(init?.body);
        throw new Error('Urgent template routing must not call API HTTP.');
      }
      const url = String(resource);
      const expected = claude
        ? 'https://api.anthropic.com/v1/models'
        : 'https://generativelanguage.googleapis.com/v1beta/models';
      if (url.split('?')[0] !== expected)
        throw new Error('Unexpected synthetic API catalog request.');
      catalogReads += 1;
      return {
        status: 200,
        url,
        redirected: false,
        json: async () =>
          claude
            ? { data: [{ id: modelId, display_name: 'Claude Synthetic' }] }
            : {
                models: [
                  {
                    name: `models/${modelId}`,
                    displayName: 'Gemini Synthetic',
                    supportedGenerationMethods: ['generateContent'],
                  },
                ],
              },
      } as Response;
    });

  return {
    proposals,
    assertOrdinarySelection(execution: {
      readonly providerId: string;
      readonly modelId: string;
      readonly recipient: string;
      readonly remoteProcessing: boolean;
    }) {
      // A refused selection would also make zero calls but would not prove
      // that this exact vendor can serve the ordinary, non-template route.
      expect(execution).toMatchObject({
        providerId,
        modelId,
        recipient: descriptor.recipient,
        remoteProcessing: true,
      });
      // Today's API selection binds an ordinary provider, not an owned native
      // template slot. This is not proof of a future API template admission.
      expect(
        captureNativeConversationSelectionWitness()?.(providerId, 'template'),
      ).toBeNull();
      expect(catalogReads).toBeGreaterThan(0);
      expect(
        fetchHttp.mock.calls.every(([, init]) => init?.method === 'GET'),
      ).toBe(true);
    },
  };
}
