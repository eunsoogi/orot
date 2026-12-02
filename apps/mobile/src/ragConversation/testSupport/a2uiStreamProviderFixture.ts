import {
  createChatGPTPlanProvider,
  type ChatGPTPlanNativeEvent,
} from '@orot/provider-openai';

const requestId = 'synthetic-native-stream';

/** Drive the real provider adapter with an isolated synthetic native stream. */
export function chatGPTFixture() {
  let subscribe: ((event: ChatGPTPlanNativeEvent) => void) | undefined;
  const startResponse = jest.fn(async () => {
    if (startResponse.mock.calls.length !== 1)
      throw new Error('unexpected second request');
  });
  const cancelResponse = jest.fn();
  const provider = createChatGPTPlanProvider({
    model: { slug: 'synthetic', displayName: 'Synthetic' },
    issuedClientID: 'fixture',
    requestIDFactory: () => requestId,
    bridge: {
      subscribe(listener) {
        subscribe = listener;
        return () => {
          subscribe = undefined;
        };
      },
      listModels: async () => [],
      startResponse,
      cancelResponse,
    },
  });
  return {
    provider,
    startResponse,
    cancelResponse,
    emit: (event: ChatGPTPlanNativeEvent) => subscribe?.(event),
  };
}
