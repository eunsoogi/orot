import { apiKeyProviders } from '../../../providers/apiKey/apiKeyProviderRegistry';
import { verifiedConversationStreamFixture } from '../../../ragConversation/testSupport/verifiedConversationStreamFixture';
import { conversationReceiptProvider } from '../conversationReceiptProvider';
import type { LanguageModelProvider } from '@orot/model-runtime';
import { warmConversationProviderGuard } from '../warmConversationProviderGuard';
import { pairRows } from '../../../../test-support/pairRows';

test.each(['volatile epoch', 'durable owner'])(
  '%s loss after provider resolution cannot enter any warm transport',
  async lost => {
    const provider: LanguageModelProvider = {
      kind: 'language-model',
      id: 'synthetic',
      displayName: 'Synthetic',
      capabilities: {
        inputTypes: ['text'],
        streaming: true,
        structuredOutput: false,
        toolCalling: true,
      },
      generate: jest.fn(async () => {
        throw new Error('not an authorized call');
      }),
      stream: jest.fn(async function* () {
        yield await Promise.reject(new Error('not an authorized call'));
      }),
      searchPublicWeb: jest.fn(async () => {
        throw new Error('not an authorized call');
      }),
    };
    let allowed = true;
    let owner = true;
    const recheckOwner = jest.fn(async () => owner);
    const guarded = warmConversationProviderGuard(
      provider,
      () => allowed,
      recheckOwner,
    );
    const lazy = guarded.stream!({ messages: [] } as never);
    if (lost === 'volatile epoch') allowed = false;
    else owner = false;
    const blocked = { ok: false, error: { code: 'invalid_provider' } };
    await expect(
      guarded.generate({ messages: [] } as never),
    ).resolves.toMatchObject(blocked);
    await expect(lazy[Symbol.asyncIterator]().next()).resolves.toMatchObject({
      value: blocked,
    });
    await expect(
      guarded.searchPublicWeb!({ query: 'synthetic' }),
    ).resolves.toMatchObject(blocked);
    expect(recheckOwner).toHaveBeenCalledTimes(
      lost === 'durable owner' ? 3 : 0,
    );
    expect(provider.generate).not.toHaveBeenCalled();
    expect(provider.stream).not.toHaveBeenCalled();
    expect(provider.searchPublicWeb).not.toHaveBeenCalled();
  },
);

// Retire the selection while next() is pending, not just before dispatch.
test.each(
  pairRows(apiKeyProviders, [
    'chunk',
    'completion',
    'durable completion',
  ] as const).map(([descriptor, boundary]) => ({ descriptor, boundary })),
)(
  '$descriptor.displayName rejects stale $boundary before receipt or validation',
  async ({ descriptor, boundary }) => {
    const f = verifiedConversationStreamFixture(descriptor, false);
    let current = true;
    let owner = true;
    const durable = jest.fn(async () => owner);
    const receipt = jest.fn();
    const model = conversationReceiptProvider(
      warmConversationProviderGuard(f.provider, () => current, durable),
      receipt,
    );
    const stream = model.stream!({ messages: [] })[Symbol.asyncIterator]();
    const first = stream.next();
    await f.opened.wait;
    expect(receipt).not.toHaveBeenCalled();
    if (boundary === 'chunk') current = false;
    f.read.open();
    let late = first;
    if (boundary !== 'chunk') {
      await expect(first).resolves.toMatchObject({
        value: { ok: true, value: { type: 'text_delta' } },
      });
      expect(receipt.mock.calls).toEqual([['response_started']]);
      expect(durable).toHaveBeenCalledTimes(1);
      late = stream.next();
      if (boundary === 'completion') current = false;
      else owner = false;
    }
    f.completed.open();
    await expect(late).resolves.toMatchObject({
      done: false,
      value: { ok: false, error: { code: 'invalid_provider' } },
    });
    expect(receipt).toHaveBeenCalledTimes(boundary === 'chunk' ? 0 : 1);
    await expect(stream.next()).resolves.toMatchObject({ done: true });
  },
);
