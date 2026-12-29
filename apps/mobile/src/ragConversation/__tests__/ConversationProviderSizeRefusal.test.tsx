import { connectResponsesAccount } from '../../providers/openAiResponses/testSupport/connectedResponsesAccount';
import { screen } from '@testing-library/react-native';
import type { LanguageModelProvider } from '@orot/model-runtime';
import { createApiKeyLanguageModelProvider } from '../../providers/apiKey/apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../../providers/apiKey/apiKeyProviderRegistry';
import { syntheticApiHttp } from '../../providers/apiKey/testSupport/syntheticApiHttp';
import {
  streamFrame,
  streamKey,
} from '../../providers/apiKey/testSupport/syntheticApiKeyStream';
import type { ApiHttpStreamPacket } from '../../providers/apiKey/apiKeyProviderTypes';
import { createOpenAiResponsesConversationProvider } from '../../providers/openAiResponses/openAiResponsesConversationAdapter';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import {
  failedTurn,
  opening,
  partial,
  tooLarge,
  oneShot,
} from '../testSupport/contextLimitConversationFixture';

connectResponsesAccount();

jest.mock('../../layout/AiResponseText', () => ({
  AiResponseText: require('react-native').Text,
}));

function asOrdinary(provider: LanguageModelProvider) {
  const selected = {
    ...provider,
    capabilities: { ...provider.capabilities, ...oneShot },
    generate: provider.generate.bind(provider),
  };
  return {
    provider: selected,
    sent: jest.spyOn(selected, 'generate'),
    remoteProcessing: true,
  };
}

async function expectSizeRefusal(provider: LanguageModelProvider) {
  const { store, sent, session } = await failedTurn(asOrdinary(provider), {
    opening,
    partial,
  });
  try {
    expect(screen.getByText(opening)).toBeTruthy();
    expect(screen.getByText(partial)).toBeTruthy();
    expect(screen.getAllByText(tooLarge)).toHaveLength(1);
    expect(session.messages.at(-1)).toMatchObject({
      role: 'assistant',
      content: partial,
      activity: tooLarge,
      incomplete: true,
    });
    expect(sent).toHaveBeenCalledTimes(1);
  } finally {
    store.dispose();
  }
}

test('actual Claude admission size refusal stays visible in Conversation', async () => {
  const http = syntheticApiHttp({
    status: 413,
    json: { type: 'error', error: { type: 'request_too_large' } },
  });
  const provider = createApiKeyLanguageModelProvider({
    descriptor: apiKeyProviderDescriptor('anthropic-api')!,
    modelId: 'synthetic-claude',
    modelDisplayName: 'Synthetic Claude',
    requestKey: async () => streamKey,
    transport: http.transport,
  });
  await expectSizeRefusal(provider);
  expect(http.requests).toHaveLength(1);
});

const contextCode = 'context_length_exceeded';
const creation = streamFrame({
  type: 'response.created',
  response: { id: 'synthetic-turn' },
});

test.each([
  {
    name: 'HTTP 400',
    packets: [
      {
        type: 'httpError',
        status: 400,
        body: JSON.stringify({ error: { code: contextCode } }),
      },
    ],
  },
  {
    name: 'SSE error',
    packets: [creation, streamFrame({ type: 'error', code: contextCode })],
  },
  {
    name: 'SSE failed',
    packets: [
      creation,
      streamFrame({
        type: 'response.failed',
        response: {
          id: 'synthetic-turn',
          status: 'failed',
          error: { code: contextCode },
        },
      }),
    ],
  },
] satisfies readonly {
  name: string;
  packets: readonly ApiHttpStreamPacket[];
}[])(
  'actual OpenAI Responses size refusal stays visible in Conversation: $name',
  async ({ packets }) => {
    const { revision } = await voiceSettingsStore.accountStatus();
    const transport = jest.fn(async function* () {
      yield* packets;
      yield { type: 'end' } as const;
    });
    const provider = createOpenAiResponsesConversationProvider(
      'synthetic-responses',
      revision,
      transport,
    );
    if (!provider)
      throw new Error('Synthetic Responses account was not admitted.');
    await expectSizeRefusal(provider);
    expect(transport).toHaveBeenCalledTimes(1);
  },
);
