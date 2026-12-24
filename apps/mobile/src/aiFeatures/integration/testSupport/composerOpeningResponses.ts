import type { ApiHttpStreamTransport } from '../../../providers/apiKey/apiKeyProviderTypes';
import * as nativeStream from '../../../providers/apiKey/nativeApiHttpStream';
import { jsonBody } from '../../../providers/apiKey/testSupport/syntheticApiHttp';
import { streamKey } from '../../../providers/apiKey/testSupport/syntheticApiKeyStream';
import { OPENAI_RESPONSES_PROVIDER_ID } from '../../../providers/openAiResponses/openAiResponsesIdentity';
import {
  responsesCallItem,
  responsesTurn,
} from '../../../providers/openAiResponses/testSupport/responsesToolTurn';
import { providerSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import { voiceSettingsStore } from '../../../voiceSettings/voiceSettingsStore';
import { installNativeModule } from '../../../../test-support/installNativeModule';
import type { ComposerOpeningReply } from './composerOpeningRoute';

/** A model with bundled Conversation evidence; its account row is synthetic. */
const modelId = 'gpt-5.2';
const modelsUrl = 'https://api.openai.com/v1/models';

/** The app's Responses adapter receives synthetic event streams. */
export function composerResponsesTransport(
  reply: ComposerOpeningReply,
  beforeReply: () => Promise<void>,
) {
  let calls = 0;
  let reviews = 0;
  const message = (text: string) => ({
    type: 'message',
    id: 'item-message',
    status: 'completed',
    role: 'assistant',
    content: [{ type: 'output_text', text }],
  });
  const stream: ApiHttpStreamTransport = async function* (request) {
    const body = jsonBody(request) as { tools?: readonly unknown[] };
    if (body.tools?.length) {
      calls++;
      await beforeReply();
      yield* responsesTurn('synthetic-choice', [
        responsesCallItem({
          id: 'synthetic-tool',
          name: 'propose_conversation_template',
          arguments: {
            intent: 'ordinary',
            urgency: reply.urgency,
            opening: reply.opening,
            openingLayout: 'plain',
          },
        }),
      ]);
    } else if (JSON.stringify(body).includes('Review untrusted strings')) {
      reviews++;
      await reply.beforeVerdict?.();
      yield* responsesTurn('synthetic-review', [message(reply.review)]);
    } else yield* responsesTurn('synthetic-final', [message(reply.finalText)]);
  };
  return { stream, calls: () => calls, reviews: () => reviews };
}

/** Connects a synthetic key and refreshes its catalog as Settings does, then
 * leaves the saved-model loader, key owner and adapter of the app in place. */
export async function connectComposerResponses(
  current: () => ApiHttpStreamTransport,
) {
  const restore = installNativeModule('HttpEventStreamModule', {
    start: jest.fn(),
    cancel: jest.fn(),
    addListener: jest.fn(),
    removeListeners: jest.fn(),
  });
  jest
    .spyOn(nativeStream, 'nativeApiHttpStreamTransport')
    .mockImplementation((...sent) => current()(...sent));
  jest.spyOn(globalThis, 'fetch').mockImplementation(async resource => {
    expect(String(resource)).toBe(modelsUrl);
    const json = async () => ({ object: 'list', data: [{ id: modelId }] });
    return { ok: true, status: 200, url: modelsUrl, json } as Response;
  });
  const connect = async (key: string) => {
    await voiceSettingsStore.setAccountKey(key);
    await voiceSettingsStore.refreshMenuResponsesCatalog(
      new AbortController().signal,
      () => true,
    );
  };
  await connect(streamKey);
  const selection = { providerId: OPENAI_RESPONSES_PROVIDER_ID, modelId };
  await providerSelectionStore.save(selection);
  return {
    selection,
    restore,
    replaceKey: () => voiceSettingsStore.setAccountKey('synthetic-key-new'),
    removeKey: () => voiceSettingsStore.setAccountKey(''),
    reconnect: () => connect('synthetic-key-new'),
  };
}
