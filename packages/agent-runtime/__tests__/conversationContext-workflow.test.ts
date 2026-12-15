import { MIN_VERBATIM_TAIL_TURNS, prepareConversationContext } from '../src';
import { syntheticPorts, syntheticStore, syntheticTurns } from './conversationContext-fixtures';

const signal = () => new AbortController().signal;
const budgetBytes = 2400;

test('sends the whole eligible session verbatim while it fits, with no summary request', async () => {
  const store = syntheticStore(syntheticTurns(6));
  const { ports, summarize } = syntheticPorts(store, { budgetBytes: 100_000 });
  const result = await prepareConversationContext(ports, signal());
  expect(result).toMatchObject({ status: 'ready', mode: 'full', summaryRequests: 0 });
  if (result.status === 'ready') expect(result.context.turns).toHaveLength(6);
  expect(summarize).not.toHaveBeenCalled();
});

test('crossing the budget sends one summary request and later turns reuse the checkpoint', async () => {
  const store = syntheticStore(syntheticTurns(20));
  const { ports, summarize, publish } = syntheticPorts(store, { budgetBytes });
  const first = await prepareConversationContext(ports, signal());
  expect(first).toMatchObject({ status: 'ready', mode: 'compacted', summaryRequests: 1 });
  expect(summarize).toHaveBeenCalledTimes(1);
  expect(summarize.mock.calls[0]![0].turns.map((t) => t.id)).toEqual(
    syntheticTurns(16).map((t) => t.id),
  );
  expect(publish.mock.calls[0]![0].count).toBe(16);
  if (first.status !== 'ready') throw new Error('unreachable');
  expect(first.context.turns.map((t) => t.id)).toEqual([
    'turn-17',
    'turn-18',
    'turn-19',
    'turn-20',
  ]);
  expect(first.context.turns[3]).toEqual(syntheticTurns(1, 20)[0]);

  store.append(syntheticTurns(1, 21));
  const second = await prepareConversationContext(ports, signal());
  expect(second).toMatchObject({ status: 'ready', mode: 'checkpoint', summaryRequests: 0 });
  if (second.status === 'ready')
    expect(second.context.turns.map((t) => t.id)).toEqual([
      'turn-17',
      'turn-18',
      'turn-19',
      'turn-20',
      'turn-21',
    ]);
  expect(summarize).toHaveBeenCalledTimes(1);
});

test('extends a checkpoint with only the newly covered turns once its tail no longer fits', async () => {
  const store = syntheticStore(syntheticTurns(20));
  const { ports, summarize } = syntheticPorts(store, { budgetBytes });
  await prepareConversationContext(ports, signal());
  store.append(syntheticTurns(10, 21));
  const result = await prepareConversationContext(ports, signal());
  expect(result).toMatchObject({ status: 'ready', mode: 'compacted' });
  expect(summarize).toHaveBeenCalledTimes(2);
  const input = summarize.mock.calls[1]![0];
  expect(input.previousSummary).toBe('Summary of 16');
  expect(input.turns[0]!.id).toBe('turn-17');
  expect(input.turns.at(-1)!.id).toBe('turn-26');
  if (result.status === 'ready') expect(result.context.turns).toHaveLength(MIN_VERBATIM_TAIL_TURNS);
});

test('a changed route identity does not reuse another route checkpoint', async () => {
  const store = syntheticStore(syntheticTurns(20));
  const a = syntheticPorts(store, { budgetBytes, route: 'provider-a:model-a:account-a' });
  await prepareConversationContext(a.ports, signal());
  const b = syntheticPorts(store, { budgetBytes, route: 'provider-a:model-a:account-b' });
  const result = await prepareConversationContext(b.ports, signal());
  expect(result).toMatchObject({ mode: 'compacted' });
  expect(b.summarize).toHaveBeenCalledTimes(1);
});

test.each(['declined', 'failed', 'cancelled', 'unusable', 'over_budget'] as const)(
  'a %s summary falls back to the verbatim tail with the omission notice',
  async (status) => {
    const store = syntheticStore(syntheticTurns(20));
    const { ports, publish } = syntheticPorts(store, {
      budgetBytes,
      summarize: () => ({ status }),
    });
    const result = await prepareConversationContext(ports, signal());
    expect(result).toMatchObject({
      status: 'fallback',
      reason: status,
      omittedOlderTurns: true,
      summaryRequests: 1,
    });
    if (result.status !== 'fallback') throw new Error('unreachable');
    expect(result.context.summary).toBeUndefined();
    expect(result.context.turns.length).toBeGreaterThanOrEqual(MIN_VERBATIM_TAIL_TURNS);
    expect(result.context.turns.at(-1)).toEqual(syntheticTurns(1, 20)[0]);
    expect(publish).not.toHaveBeenCalled();
    expect(store.checkpoints.size).toBe(0);
  },
);

test('a prefix that changed while summarizing discards the summary', async () => {
  const store = syntheticStore(syntheticTurns(20));
  const { ports } = syntheticPorts(store, { budgetBytes });
  // The store reports a deletion inside the prefix during summarization.
  ports.publish = async () => 'prefix_changed';
  const result = await prepareConversationContext(ports, signal());
  expect(result).toMatchObject({ status: 'fallback', reason: 'prefix_changed' });
  if (result.status === 'fallback') expect(result.context.summary).toBeUndefined();
});

test('reports an owner change or cancellation without sending a summary request', async () => {
  const store = syntheticStore(syntheticTurns(20));
  const { ports, summarize } = syntheticPorts(store, { budgetBytes });
  const retired = { ...ports, read: async () => ({ status: 'owner_changed' as const }) };
  expect(await prepareConversationContext(retired, signal())).toEqual({
    status: 'unavailable',
    reason: 'owner_changed',
  });
  const controller = new AbortController();
  controller.abort();
  expect(await prepareConversationContext(ports, controller.signal)).toEqual({
    status: 'unavailable',
    reason: 'cancelled',
  });
  expect(summarize).not.toHaveBeenCalled();
});

test('writes nothing to the console while preparing context', async () => {
  const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
    jest.spyOn(console, m).mockImplementation(() => undefined),
  );
  try {
    const store = syntheticStore(syntheticTurns(20));
    await prepareConversationContext(syntheticPorts(store, { budgetBytes }).ports, signal());
    await prepareConversationContext(
      syntheticPorts(store, { budgetBytes, route: 'r2', summarize: () => ({ status: 'failed' }) })
        .ports,
      signal(),
    );
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
});
