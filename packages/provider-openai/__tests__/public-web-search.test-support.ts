import { createChatGPTPlanProvider } from '../src';
import type { ChatGPTPlanPublicWebRequest } from '../src';
import { FakeBridge } from './providerTestSupport';

export const webSearch = {
  callCount: 1,
  citations: [{ url: 'https://example.org/source', title: 'Synthetic source' }],
};
export const text = 'Synthetic public explanation.';

export function fixture(onStart?: (bridge: FakeBridge, id: string) => Promise<void>) {
  const bridge = new FakeBridge();
  const startPublicWebSearch = jest.fn(
    async (id: string, _account: string, _request: ChatGPTPlanPublicWebRequest) => {
      if (onStart) return onStart(bridge, id);
      bridge.emit({ requestId: id, type: 'response_started', responseId: 'synthetic-response' });
      bridge.emit({ requestId: id, type: 'text_delta', text });
      bridge.emit({ requestId: id, type: 'completed', text, webSearch });
    },
  );
  const extended = Object.assign(bridge, { startPublicWebSearch });
  const provider = createChatGPTPlanProvider({
    bridge: extended,
    issuedClientID: 'synthetic-account',
    model: { slug: 'gpt-6-luna', displayName: 'GPT-6-Luna' },
    requestIDFactory: () => 'public-request',
  });
  return { bridge, provider, startPublicWebSearch };
}
