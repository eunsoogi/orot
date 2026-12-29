import { expect, it } from '@jest/globals';
import { createChatGPTPlanProvider } from '../src';
import { baseRequest, FakeBridge } from './providerTestSupport';

it('reports the handoff once, before the first event of the reply', async () => {
  const calls: string[] = [];
  const bridge = new FakeBridge(async (requestId, target) => {
    // The native call returns first; its events arrive later.
    await Promise.resolve();
    calls.push('reply');
    target.emit({ requestId, type: 'completed', text: 'Done' });
  });
  const provider = createChatGPTPlanProvider({
    bridge,
    issuedClientID: 'issued-client',
    model: { slug: 'gpt-test', displayName: 'Test model' },
    requestIDFactory: () => 'request-1',
  });
  const events = [];
  for await (const result of provider.stream!(baseRequest, {
    onTransportDispatch: () => {
      calls.push('handoff');
    },
  }))
    events.push(result);
  expect(calls).toEqual(['handoff', 'reply']);
  expect(events.at(-1)).toMatchObject({ ok: true, value: { type: 'completed' } });
});
