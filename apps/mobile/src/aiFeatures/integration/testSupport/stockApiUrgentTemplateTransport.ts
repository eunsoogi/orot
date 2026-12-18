import * as keychain from 'react-native-keychain';
import type { ExecutionConsentPort } from '@orot/agent-runtime';
import { routedVisitRequests } from './urgentTemplateKindRequests';
import { catalogEntry } from './remoteConversationHttp';
import { captureNativeConversationSelectionWitness } from '../conversationNativeSelectionWitness';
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
const openingInstruction =
  'Write one brief natural Korean opening reply to this particular user request, before any investigation. ';
const openingSystem = (value: unknown) =>
  typeof value === 'string' &&
  value.startsWith(openingInstruction) &&
  value.includes(
    'Return JSON with only text (the opening sentence) and layout (plain or card)',
  );
function wireOpeningText(
  body: string,
  claude: boolean,
  modelId: string,
): string | undefined {
  const wire = JSON.parse(body);
  if (wire.tools !== undefined) return;
  if (claude) {
    const [message] = wire.messages ?? [];
    const [part] = message?.content ?? [];
    const expectedKeys = wire.stream === true ? 5 : 4;
    if (
      Object.keys(wire).length === expectedKeys &&
      wire.model === modelId &&
      wire.max_tokens === 128 &&
      openingSystem(wire.system) &&
      wire.messages?.length === 1 &&
      message?.role === 'user' &&
      message.content.length === 1 &&
      part?.type === 'text' &&
      typeof part.text === 'string'
    )
      return part.text;
    return;
  }
  const [message] = wire.contents ?? [];
  const [part] = message?.parts ?? [];
  if (
    Object.keys(wire).length === 3 &&
    wire.generationConfig?.maxOutputTokens === 128 &&
    wire.systemInstruction?.parts?.length === 1 &&
    openingSystem(wire.systemInstruction.parts[0]?.text) &&
    wire.contents?.length === 1 &&
    message?.role === 'user' &&
    message.parts.length === 1 &&
    typeof part?.text === 'string'
  )
    return part.text;
}

function hasTemplateTool(body: string, claude: boolean) {
  const wire = JSON.parse(body);
  return (
    Array.isArray(wire.tools) &&
    wire.tools.some(
      (entry: { name?: string; functionDeclarations?: { name: string }[] }) =>
        claude
          ? entry.name === templateTool
          : entry.functionDeclarations?.some(
              tool => tool.name === templateTool,
            ),
    )
  );
}
/** Real stock resolver and wire adapter, with only device credentials and the
 * HTTP endpoint replaced. The urgent turn must never send a template POST. */
export function stockApiUrgentTemplateTransport(
  adapter: (typeof urgentApiTemplateAdapters)[number],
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
      ? { service, storage: 'synthetic' as never }
      : ((await prior?.(account, password, options)) ?? false),
  );
  const catalog = syntheticApiHttp({
    status: 200,
    json: claude
      ? { data: [syntheticAnthropicModel(modelId)] }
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
  const openings: string[] = [];
  let unexpectedRequests = 0;
  let catalogReads = 0;
  const catalogUrl = 'https://generativelanguage.googleapis.com/v1beta/models';
  const generateUrl = claude
    ? 'https://api.anthropic.com/v1/messages'
    : `${catalogUrl}/${modelId}:generateContent`;
  const streamUrl = claude
    ? generateUrl
    : `${catalogUrl}/${modelId}:streamGenerateContent?alt=sse`;
  const matchOpeningPost = (body: string) => {
    try {
      if (hasTemplateTool(body, claude)) proposals.push(templateTool);
      else return wireOpeningText(body, claude, modelId);
    } catch {
      return;
    }
  };
  jest
    .spyOn(nativeApiHttpStream, 'nativeApiHttpStreamTransport')
    .mockImplementation(async function* (request) {
      const opening =
        request.url === streamUrl &&
        request.method === 'POST' &&
        typeof request.body === 'string'
          ? matchOpeningPost(request.body)
          : undefined;
      if (opening !== undefined) {
        openings.push(opening);
        yield { type: 'httpError', status: 503, body: '{}' };
        return;
      }
      unexpectedRequests++;
      throw new Error('Unexpected synthetic API stream request.');
    });
  const emptyJson = async () => ({});
  const unavailable = { status: 503, redirected: false, json: emptyJson };
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (resource, init) => {
    const url = String(resource);
    const opening =
      url === generateUrl &&
      init?.method === 'POST' &&
      typeof init.body === 'string'
        ? matchOpeningPost(init.body)
        : undefined;
    if (opening !== undefined) {
      openings.push(opening);
      return { ...unavailable, url } as Response;
    }
    if (init?.method === 'GET') catalogReads++;
    unexpectedRequests++;
    throw new Error('Unexpected synthetic API request.');
  });
  return {
    proposals,
    assertOrdinarySelection(
      execution: Pick<
        OutboundApproval,
        'providerId' | 'modelId' | 'recipient' | 'remoteProcessing'
      >,
      request: string,
      consentCalls: readonly [OutboundApproval][],
    ) {
      // Zero calls alone could mean the selection was refused.
      expect(execution).toMatchObject({
        providerId,
        modelId,
        recipient: descriptor.recipient,
        remoteProcessing: true,
      });
      // Ordinary API selection must not establish native template admission.
      expect(
        captureNativeConversationSelectionWitness()?.(providerId, 'template'),
      ).toBeNull();
      expect(catalogReads).toBe(0);
      const opening = routedVisitRequests.some(
        candidate => candidate === request,
      )
        ? request
        : undefined;
      const approvals = consentCalls.map(([approval]) => approval);
      expect(unexpectedRequests).toBe(0);
      expect(openings).toEqual(opening === undefined ? [] : [opening]);
      if (opening === undefined) {
        expect(approvals).toEqual([]);
      } else {
        expect(approvals).toHaveLength(1);
        const [approval] = approvals;
        expect(approval).toMatchObject({
          providerId,
          modelId,
          recipient: descriptor.recipient,
          remoteProcessing: true,
          consentScope: { purpose: 'record_conversation' },
        });
        const system = approval?.payload.messages[0];
        expect(system?.role === 'system' && openingSystem(system.content)).toBe(
          true,
        );
        expect(approval?.payload).toEqual({
          maxOutputTokens: 128,
          messages: [system, { role: 'user', content: opening }],
        });
      }
    },
  };
}
