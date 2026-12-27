import { APPLE_PCC_PROVIDER_ID, APPLE_PROVIDER_ID } from '@orot/provider-apple';
import {
  providerSuccess,
  type LanguageModelResponse,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import type { ChatGPTPlanNativeEvent } from '@orot/provider-openai';
import {
  appleFoundationModelsNativeBridge,
  applePrivateCloudComputeNativeBridge,
} from '../../../providers/apple/nativeBridge';
import { chatGPTPlanNativeBridge } from '../../../providers/openai';
import { nativeChatGPTSelectionServices } from '../../../providers/selection/chatGPTServices';
import { providerSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../../../providers/selection/options';
import { APPLE_PCC_MODEL_ID } from '../../../providers/selection/privateCloudCompute';

import {
  syntheticPlanCatalog,
  syntheticPlanCredential,
} from './syntheticPlanCatalog';

export const conversationTemplateAdapters = [
  'apple',
  'pcc',
  'chatgpt',
] as const;
type Adapter = (typeof conversationTemplateAdapters)[number];

// Keep resolver, selected-model witness and adapter code in the mounted route.
// Only the catalog, Keychain read and provider responses are synthetic.
export function stockConversationTemplateTransport(
  adapter: Adapter,
  /** The router double sees the user text and the router's system guidance. */
  intent: (
    prompt: string,
    guidance: string,
  ) => string | { intent: string; urgency?: 'urgent' | 'not-urgent' },
  workflow: (
    request: Pick<LanguageModelRequest, 'messages' | 'responseFormat'> & {
      tools?: readonly { name: string }[];
    },
  ) => LanguageModelResponse = () => ({
    text: 'ALLOW',
    finishReason: 'complete',
    toolCalls: [],
  }),
) {
  const proposals: string[] = [];
  const suggest = (prompt: string, guidance: unknown) => {
    proposals.push(prompt);
    const chosen = intent(prompt, typeof guidance === 'string' ? guidance : '');
    const args: Record<string, string> =
      typeof chosen === 'string'
        ? { intent: chosen, urgency: 'not-urgent' }
        : chosen.urgency !== undefined
          ? { intent: chosen.intent, urgency: chosen.urgency }
          : { intent: chosen.intent };
    return {
      id: 'synthetic-template-choice',
      name: 'propose_conversation_template',
      arguments: args,
    };
  };
  const account = {
    issuedClientID: 'synthetic-account',
    requiresSignIn: false,
    hasDirectPlanAccess: true,
  };
  const planModel = {
    id: 'gpt-synthetic',
    slug: 'gpt-synthetic',
    displayName: 'Synthetic Plan',
  };
  if (adapter === 'chatgpt') {
    syntheticPlanCredential();
    syntheticPlanCatalog(account.issuedClientID, () => [planModel]);
  }
  const selection =
    adapter === 'chatgpt'
      ? {
          providerId: `chatgpt-plan:${account.issuedClientID}:${planModel.slug}`,
          modelId: planModel.slug,
        }
      : adapter === 'pcc'
        ? { providerId: APPLE_PCC_PROVIDER_ID, modelId: APPLE_PCC_MODEL_ID }
        : {
            providerId: APPLE_PROVIDER_ID,
            modelId: APPLE_FOUNDATION_MODEL_SELECTION_ID,
          };
  jest.spyOn(providerSelectionStore, 'load').mockResolvedValue(selection);
  const appleReply = (
    request: Parameters<typeof appleFoundationModelsNativeBridge.generate>[0],
  ): LanguageModelResponse => {
    if (
      !request.tools?.some(
        tool => tool.name === 'propose_conversation_template',
      )
    )
      return workflow(request);
    const prompt = request.messages.find(message => message.role === 'user');
    if (prompt?.role !== 'user' || typeof prompt.content !== 'string')
      throw new Error('Missing typed proposal');
    return {
      text: '',
      finishReason: 'tool_calls',
      toolCalls: [
        suggest(
          prompt.content,
          request.messages
            .filter(message => message.role === 'system')
            .map(message => ('content' in message ? message.content : ''))
            .join('\n'),
        ),
      ],
    };
  };
  const local = jest
    .spyOn(appleFoundationModelsNativeBridge, 'generate')
    .mockImplementation(async request => {
      expect(adapter).toBe('apple');
      return appleReply(request);
    });
  const pcc = jest
    .spyOn(applePrivateCloudComputeNativeBridge, 'generate')
    .mockImplementation(async request => {
      expect(adapter).toBe('pcc');
      return appleReply(request);
    });
  const streams = (
    [
      ['apple', appleFoundationModelsNativeBridge],
      ['pcc', applePrivateCloudComputeNativeBridge],
    ] as const
  ).map(([route, bridge]) =>
    jest.spyOn(bridge, 'stream').mockImplementation(async function* (request) {
      expect(adapter).toBe(route);
      yield { type: 'completed', response: appleReply(request) };
    }),
  );
  jest
    .spyOn(appleFoundationModelsNativeBridge, 'getAvailability')
    .mockResolvedValue({ status: 'available', contextWindowTokens: 4096 });
  jest
    .spyOn(applePrivateCloudComputeNativeBridge, 'getAvailability')
    .mockResolvedValue({ status: 'available' });
  jest
    .spyOn(nativeChatGPTSelectionServices, 'listAccounts')
    .mockResolvedValue([account]);
  jest
    .spyOn(nativeChatGPTSelectionServices, 'listModels')
    .mockResolvedValue(providerSuccess([planModel]));
  jest
    .spyOn(nativeChatGPTSelectionServices, 'loadAccountSummary')
    .mockResolvedValue(account);
  const listeners = new Set<(event: ChatGPTPlanNativeEvent) => void>();
  jest
    .spyOn(chatGPTPlanNativeBridge, 'subscribe')
    .mockImplementation(listener => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    });
  const plan = jest
    .spyOn(chatGPTPlanNativeBridge, 'startResponse')
    .mockImplementation(async (requestId, accountId, request) => {
      expect(adapter).toBe('chatgpt');
      expect(accountId).toBe(account.issuedClientID);
      expect(request.model).toBe(planModel.slug);
      const messages = request.messages.filter(message => 'role' in message);
      const { tools } = request;
      const routing = tools?.some(
        tool => tool.name === 'propose_conversation_template',
      );
      let response: LanguageModelResponse;
      if (routing) {
        const prompt = messages.find(
          message => message.role === 'user',
        )?.content;
        if (typeof prompt !== 'string')
          throw new Error('Missing typed proposal');
        response = {
          text: '',
          finishReason: 'tool_calls',
          toolCalls: [
            suggest(
              prompt,
              messages.find(message => message.role === 'system')?.content,
            ),
          ],
        };
      } else {
        response = workflow({ messages, tools });
      }
      for (const listener of listeners)
        listener({
          requestId,
          type: 'completed',
          text: response.text,
          toolCalls: response.toolCalls.map(call => ({
            ...call,
            arguments: JSON.stringify(call.arguments),
          })),
        });
    });
  return {
    selection,
    proposals,
    calls: () =>
      local.mock.calls.length +
      pcc.mock.calls.length +
      plan.mock.calls.length +
      streams.reduce((count, stream) => count + stream.mock.calls.length, 0),
  };
}

/** A router double that picks a template for a regenerate request only when
 * the router guidance states that regenerating a deliverable creates one, so
 * mounted tests prove the shipped guidance rather than a fixed choice. */
export const routesRegeneration = (guidance: string) =>
  guidance.includes(
    'Asking to make one of these deliverables again, regenerate it',
  );
