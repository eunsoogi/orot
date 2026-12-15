import type { ExecutionConsentPort } from '@orot/agent-runtime';
import { routedVisitRequests } from './urgentTemplateKindRequests';
import { captureNativeConversationSelectionWitness } from '../conversationNativeSelectionWitness';
import { apiKeyCredentialStore } from '../../../providers/apiKey/apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import * as nativeApiHttpStream from '../../../providers/apiKey/nativeApiHttpStream';
import {
  syntheticAnthropicKey,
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

  const proposals: string[] = [];
  const openings: string[] = [];
  let unexpectedRequests = 0;
  let catalogReads = 0;
  const catalogUrl = claude
    ? 'https://api.anthropic.com/v1/models'
    : 'https://generativelanguage.googleapis.com/v1beta/models';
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
      // A malformed wire body is an unexpected request, never an opening.
    }
    return undefined;
  };
  jest
    .spyOn(nativeApiHttpStream, 'nativeApiHttpStreamTransport')
    .mockImplementation(async function* (request) {
      if (
        request.url === streamUrl &&
        request.method === 'POST' &&
        typeof request.body === 'string'
      ) {
        const opening = matchOpeningPost(request.body);
        if (opening !== undefined) {
          openings.push(opening);
          yield { type: 'httpError', status: 503, body: '{}' };
          return;
        }
      }
      unexpectedRequests++;
      throw new Error('Unexpected synthetic API stream request.');
    });
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (resource, init) => {
    const url = String(resource);
    if (
      url === generateUrl &&
      init?.method === 'POST' &&
      typeof init.body === 'string'
    ) {
      const opening = matchOpeningPost(init.body);
      if (opening !== undefined) {
        openings.push(opening);
        // Keep the optional preview unavailable so no review or preview
        // journal is created. The mounted test still requires ordinary RAG.
        return {
          status: 503,
          url,
          redirected: false,
          json: async () => ({}),
        } as Response;
      }
    }
    if (init?.method !== 'GET' || url.split('?')[0] !== catalogUrl) {
      unexpectedRequests++;
      throw new Error('Unexpected synthetic API request.');
    }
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
    assertOrdinarySelection(
      execution: {
        readonly providerId: string;
        readonly modelId: string;
        readonly recipient: string;
        readonly remoteProcessing: boolean;
      },
      request: string,
      consentCalls: readonly [OutboundApproval][],
    ) {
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
      // The saved pair and credential select text without a model-list GET.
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
