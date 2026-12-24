export {};

test('a held Apple native handoff cannot launch with a retired offered recipient', async () => {
  const { guardProviderAuthorization } =
    require('../../../../../../packages/agent-runtime/src/multiAgent/authorizedProvider') as typeof import('../../../../../../packages/agent-runtime/src/multiAgent/authorizedProvider');
  const { runAppleNativeHandoff } =
    require('../../../../../../packages/provider-apple/src/nativeHandoff') as typeof import('../../../../../../packages/provider-apple/src/nativeHandoff');
  const stock =
    require('../../../../../../packages/model-runtime/src') as typeof import('../../../../../../packages/model-runtime/src');
  const bridged = jest.fn();
  let release!: () => void;
  const available = new Promise<void>(done => {
    release = done;
  });
  let reached!: () => void;
  const checking = new Promise<void>(done => {
    reached = done;
  });
  let searchCurrent = true;
  const guarded = guardProviderAuthorization(
    {
      kind: 'language-model',
      id: 'synthetic',
      displayName: 'Synthetic',
      capabilities: {
        inputTypes: ['text'],
        streaming: false,
        toolCalling: true,
        structuredOutput: false,
      },
      async generate(_request, options) {
        reached();
        await available;
        const sent = await runAppleNativeHandoff(options ?? {}, bridged);
        return sent
          ? stock.providerSuccess({
              text: 'fixture',
              finishReason: 'complete',
              toolCalls: [],
            })
          : stock.providerFailure({
              code: 'provider_unavailable',
              message: '',
              retryable: false,
            });
      },
    },
    () => searchCurrent,
    undefined,
    true,
  );
  const pending = guarded.provider.generate({ messages: [] });
  await checking;
  searchCurrent = false;
  release();
  await expect(pending).rejects.toThrow();
  expect(guarded.wasDenied()).toBe(true);
  expect(bridged).not.toHaveBeenCalled();
});
