import { providerSuccess } from '@orot/model-runtime';
import type { LanguageModelProvider } from '@orot/model-runtime';
import { guardConversationHistoryProvider } from '../conversationHistoryProviderGuard';

test('a request that no longer owns its dispatch never reaches the model', async () => {
  const stream = jest.fn(async function* () {
    yield providerSuccess({ type: 'text_delta' as const, text: 'synthetic' });
  });
  const provider: LanguageModelProvider = {
    kind: 'language-model',
    id: 'fixture',
    displayName: 'fixture',
    capabilities: {
      inputTypes: ['text'],
      streaming: true,
      structuredOutput: false,
      toolCalling: false,
    },
    generate: jest.fn(async () =>
      providerSuccess({
        text: 'ok',
        toolCalls: [],
        finishReason: 'complete' as const,
      }),
    ),
    stream,
  };
  const guarded = guardConversationHistoryProvider(provider, () => false);
  const events = [];
  for await (const event of guarded.stream!({ messages: [] }))
    events.push(event);
  expect(events).toEqual([expect.objectContaining({ ok: false })]);
  expect(stream).not.toHaveBeenCalled();
  const current = guardConversationHistoryProvider(provider, () => true);
  const currentEvents = [];
  for await (const event of current.stream!({ messages: [] }))
    currentEvents.push(event);
  expect(currentEvents).toEqual([
    providerSuccess({ type: 'text_delta', text: 'synthetic' }),
  ]);
  expect(stream).toHaveBeenCalledTimes(1);
  const controller = new AbortController();
  controller.abort();
  await guarded.generate({ messages: [] }, { signal: controller.signal });
  expect(provider.generate).not.toHaveBeenCalled();
});
