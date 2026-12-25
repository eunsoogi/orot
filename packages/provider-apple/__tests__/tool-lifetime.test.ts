import { AppleFoundationModelsProvider } from '../src';
import { FakeNativeBridge } from './providerTestSupport';
import { AppleToolLifetime } from '../src/toolLifetime';

const request = { messages: [{ role: 'user' as const, content: 'Search.' }] };
const toolResponse = {
  text: '',
  toolCalls: [{ id: 'bridge-owned-call', name: 'search', arguments: { query: 'test' } }],
  finishReason: 'tool_calls' as const,
};

test.each(['tool_call', 'text_delta'] as const)(
  'closing after %s cancels before ownership transfer',
  async (eventType) => {
    const bridge = new FakeNativeBridge();
    bridge.packets = [
      {
        type: 'completed',
        response: {
          ...toolResponse,
          text: eventType === 'text_delta' ? 'provisional' : '',
        },
      },
    ];
    const controller = new AbortController();
    const stream = new AppleFoundationModelsProvider(bridge).stream(request, {
      signal: controller.signal,
    });
    const first = await stream.next();
    expect(first.value).toMatchObject({ ok: true, value: { type: eventType } });
    await stream.return(undefined);
    expect(bridge.cancelled).toHaveLength(1);
    controller.abort();
    expect(bridge.cancelled).toHaveLength(1);
  },
);

// A completed bridge reply can still own an SDK callback awaiting a validated tool result.
test.each(['generate', 'stream'] as const)(
  '%s retains cancellation after a tool reply',
  async (mode) => {
    const bridge = new FakeNativeBridge();
    bridge.generated = toolResponse;
    bridge.packets = [{ type: 'completed', response: toolResponse }];
    const cancel = jest.spyOn(bridge, 'cancel');
    const controller = new AbortController();
    const provider = new AppleFoundationModelsProvider(bridge);
    if (mode === 'generate') await provider.generate(request, { signal: controller.signal });
    else
      for await (const event of provider.stream(request, { signal: controller.signal })) {
        expect(event.ok).toBe(true);
      }
    expect(cancel).not.toHaveBeenCalled();
    controller.abort();
    expect(cancel).toHaveBeenCalledTimes(1);
  },
);

test('releases a previous callback after its matching result finishes', async () => {
  const bridge = new FakeNativeBridge();
  bridge.generated = toolResponse;
  const controller = new AbortController();
  const provider = new AppleFoundationModelsProvider(bridge);
  await provider.generate(request, { signal: controller.signal });
  bridge.generated = { text: 'done', toolCalls: [], finishReason: 'complete' };
  await provider.generate(
    {
      messages: [
        ...request.messages,
        { role: 'assistant', content: '', toolCalls: toolResponse.toolCalls },
        { role: 'tool', toolCallId: 'bridge-owned-call', result: { found: true } },
      ],
    },
    { signal: controller.signal },
  );
  controller.abort();
  expect(bridge.cancelled).toEqual([]);
});

test('no elapsed time releases a pending callback, and the end of its run does so once', () => {
  jest.useFakeTimers();
  try {
    const cancel = jest.fn();
    const lifetime = new AppleToolLifetime(cancel);
    const run = new AbortController();
    lifetime.begin(request, run.signal)(toolResponse, 'request-1');
    expect(jest.getTimerCount()).toBe(0);
    jest.advanceTimersByTime(86_400_000);
    expect(cancel).not.toHaveBeenCalled();
    run.abort();
    run.abort();
    expect(cancel.mock.calls).toEqual([['request-1']]);
  } finally {
    jest.useRealTimers();
  }
});

test('the next request without a signal releases only an unanswered call without a signal', () => {
  const cancel = jest.fn();
  const lifetime = new AppleToolLifetime(cancel);
  const reply = (id: string) => ({
    ...toolResponse,
    toolCalls: [{ ...toolResponse.toolCalls[0]!, id }],
  });
  const run = new AbortController();
  lifetime.begin(request, run.signal)(reply('owned'), 'owned');
  lifetime.begin(request)(reply('first'), 'first');
  const answer = lifetime.begin({
    messages: [{ role: 'tool', toolCallId: 'first', result: {} }],
  });
  // Another request must not end a call whose result is being answered.
  lifetime.begin(request)(reply('second'), 'second');
  answer(reply('third'), 'third');
  expect(cancel).not.toHaveBeenCalled();
  lifetime.begin(request)();
  expect(cancel.mock.calls).toEqual([['second'], ['third']]);
});

test('rejects another run consuming a callback and cleans up a failed continuation', () => {
  const cancel = jest.fn();
  const lifetime = new AppleToolLifetime(cancel);
  const owner = new AbortController();
  const other = new AbortController();
  lifetime.begin(request, owner.signal)(toolResponse, 'request-1');
  const followup = {
    messages: [{ role: 'tool' as const, toolCallId: 'bridge-owned-call', result: {} }],
  };
  expect(() => lifetime.begin(followup, other.signal)).toThrow('another Apple run');
  expect(cancel).not.toHaveBeenCalled();
  lifetime.begin(followup, owner.signal)();
  owner.abort();
  expect(cancel).toHaveBeenCalledTimes(1);
});
