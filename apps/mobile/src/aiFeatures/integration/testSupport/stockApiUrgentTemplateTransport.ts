import * as keychain from '../../../storage/deviceKeychain';
import type { ExecutionConsentPort } from '@orot/agent-runtime';
import { catalogEntry } from './remoteConversationHttp';
import { apiKeyCredentialStore } from '../../../providers/apiKey/apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import { loadApiKeyCatalogOptions } from '../../../providers/apiKey/apiKeySelectionOptions';
import * as nativeApiHttpStream from '../../../providers/apiKey/nativeApiHttpStream';
import {
  syntheticAnthropicKey,
  syntheticAnthropicModel,
  syntheticApiHttp,
  syntheticGeminiKey,
} from '../../../providers/apiKey/testSupport/syntheticApiHttp';
import { providerSelectionStore } from '../../../providers/selection/keychainSelectionStore';
export const urgentApiTemplateAdapters = ['claude', 'gemini'] as const;
export type OutboundApproval = Parameters<ExecutionConsentPort['authorize']>[0];
const templateTool = 'propose_conversation_template';
type RouterChoice = () =>
  string | { intent: string; urgency?: 'urgent' | 'not-urgent' };

/** The user text of a template request, or nothing for any other request. */
function proposedText(body: string, claude: boolean): string | undefined {
  const wire = JSON.parse(body);
  const tools: { name: string }[] = claude
    ? (wire.tools ?? [])
    : (wire.tools ?? []).flatMap(
        (entry: { functionDeclarations?: { name: string }[] }) =>
          entry.functionDeclarations ?? [],
      );
  if (!tools.some(tool => tool.name === templateTool)) return;
  return claude
    ? wire.messages[0].content[0].text
    : wire.contents[0].parts[0].text;
}

/** The router's choice in each vendor's documented tool-call reply. */
function choiceReply(chosen: ReturnType<RouterChoice>, claude: boolean) {
  // These adapters check the reply against the whole declared schema.
  const args = {
    opening: '함께 살펴볼게요.',
    openingLayout: 'plain',
    urgency: 'not-urgent',
    ...(typeof chosen === 'string' ? { intent: chosen } : chosen),
  };
  const call = { id: 'synthetic-template-choice', name: templateTool };
  return claude
    ? {
        type: 'message',
        stop_reason: 'tool_use',
        content: [{ type: 'tool_use', ...call, input: args }],
      }
    : {
        candidates: [
          {
            finishReason: 'STOP',
            content: { parts: [{ functionCall: { ...call, args } }] },
          },
        ],
      };
}

/** Real stock resolver and wire adapter, with only device credentials and the
 * HTTP endpoint replaced. A template POST gets the router's choice; every other
 * request of the turn is unexpected. */
export function stockApiUrgentTemplateTransport(
  adapter: (typeof urgentApiTemplateAdapters)[number],
  routerChoice: RouterChoice,
) {
  const claude = adapter === 'claude';
  const providerId = claude ? 'anthropic-api' : 'gemini-api';
  const modelId = claude ? 'claude-synthetic' : 'gemini-4-carbon';
  const key = claude ? syntheticAnthropicKey : syntheticGeminiKey;
  const descriptor = apiKeyProviderDescriptor(providerId);
  if (!descriptor) throw new Error('Missing stock API test descriptor.');
  const epoch = 'a'.repeat(64);
  const credentials = apiKeyCredentialStore(descriptor);
  const { capture, subscribe } = credentials.credentialMutation;
  const current = capture();
  if (!current) throw new Error('Synthetic account changed');
  jest.spyOn(credentials, 'consentCredential').mockResolvedValue({
    epoch,
    isCurrent: current,
    subscribe,
  });
  jest
    .spyOn(credentials, 'requestKey')
    .mockImplementation(async expected =>
      current() && expected === epoch ? key : null,
    );
  const service = descriptor.keychainService + '.model-catalog.v1';
  const read = jest.spyOn(keychain, 'getGenericPassword');
  const fallbackRead = read.getMockImplementation();
  read.mockImplementation(
    async options =>
      (options?.service !== service && (await fallbackRead?.(options))) ||
      false,
  );
  const write = jest.spyOn(keychain, 'setGenericPassword');
  const prior = write.getMockImplementation();
  write.mockImplementation(async (account, password, options) =>
    account === 'api-key-model-catalog' && options?.service === service
      ? { service, storage: 'keychain' as const }
      : ((await prior?.(account, password, options)) ?? false),
  );
  const catalog = syntheticApiHttp({
    status: 200,
    json: claude
      ? { data: [syntheticAnthropicModel(modelId, { max_tokens: 12_345 })] }
      : catalogEntry(descriptor, modelId, undefined),
  });
  // The explicit Settings setup owns this GET, not the mounted turn.
  const ready = loadApiKeyCatalogOptions(descriptor, {
    explicitRefreshProvider: providerId,
    transport: catalog.transport,
  }).then(loaded => {
    expect(loaded.state.status).toBe('ready');
    expect(loaded.options.map(option => option.modelId)).toEqual([modelId]);
    expect(catalog.requests.map(request => request.method)).toEqual(['GET']);
  });
  ready.catch(() => undefined); // Selection still awaits the original promise.
  jest.spyOn(providerSelectionStore, 'load').mockImplementation(async () => {
    await ready;
    return { providerId, modelId };
  });
  const proposals: string[] = [];
  let unexpectedRequests = 0;
  const generateUrl = claude
    ? 'https://api.anthropic.com/v1/messages'
    : `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent`;
  jest
    .spyOn(nativeApiHttpStream, 'nativeApiHttpStreamTransport')
    .mockImplementation(async function* () {
      unexpectedRequests++;
      throw new Error('Unexpected synthetic API stream request.');
    });
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (resource, init) => {
    const url = String(resource);
    const text =
      url === generateUrl &&
      init?.method === 'POST' &&
      typeof init.body === 'string'
        ? proposedText(init.body, claude)
        : undefined;
    if (text === undefined) {
      unexpectedRequests++;
      throw new Error('Unexpected synthetic API request.');
    }
    proposals.push(text);
    const json = async () => choiceReply(routerChoice(), claude);
    return { status: 200, redirected: false, url, json } as Response;
  });
  return {
    proposals,
    /** Zero calls alone could mean the selection was refused. */
    assertSelection(
      execution: Pick<
        OutboundApproval,
        'providerId' | 'modelId' | 'recipient' | 'remoteProcessing'
      >,
    ) {
      expect(execution).toMatchObject({
        providerId,
        modelId,
        recipient: descriptor.recipient,
        remoteProcessing: true,
      });
    },
    unexpectedRequests: () => unexpectedRequests,
  };
}
