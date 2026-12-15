import {
  conversationSummaryFits,
  conversationSummaryRequest,
  createConversationSummarizer,
  prepareConversationContext,
  type ConversationContextPorts,
} from '../src';
import { syntheticPorts, syntheticStore, syntheticTurns } from './conversationContext-fixtures';
import { makeProvider } from './multiAgent-external-evidence-fixtures';

const signal = () => new AbortController().signal;
const budgetBytes = 2400;

/** At most `n` turns fit one summary request, standing in for a small window. */
function boundedPorts(store: ReturnType<typeof syntheticStore>, n: number, budget = budgetBytes) {
  const made = syntheticPorts(store, { budgetBytes: budget });
  const fitsSummary = jest.fn((input: { turns: readonly unknown[] }) => input.turns.length <= n);
  const ports: ConversationContextPorts = { ...made.ports, fitsSummary };
  return { ...made, ports, fitsSummary };
}

test('a bounded route summarizes the oldest batch, reports the rest as omitted, and catches up one request at a time', async () => {
  const store = syntheticStore(syntheticTurns(20));
  const { ports, summarize, publish } = boundedPorts(store, 6);

  const first = await prepareConversationContext(ports, signal());
  expect(summarize).toHaveBeenCalledTimes(1);
  expect(summarize.mock.calls[0]![0].turns.map((t) => t.id)).toEqual(
    syntheticTurns(6).map((t) => t.id),
  );
  expect(publish.mock.calls[0]![0].count).toBe(6);
  // Turns 7..16 are not represented yet, so they are never silently dropped.
  expect(first).toMatchObject({
    status: 'fallback',
    reason: 'catching_up',
    omittedOlderTurns: true,
    summaryRequests: 1,
  });
  if (first.status === 'fallback') {
    expect(first.context.summary).toBeUndefined();
    expect(first.context.turns.at(-1)!.id).toBe('turn-20');
    expect(first.context.turns.length).toBeGreaterThanOrEqual(4);
  }

  // The second step covers 1..12; summary plus turns 13..20 now fit, so the
  // request is complete with every remaining turn verbatim.
  const second = await prepareConversationContext(ports, signal());
  expect(summarize).toHaveBeenCalledTimes(2);
  const extend = summarize.mock.calls[1]![0];
  expect(extend.previousSummary).toBe('Summary of 6');
  expect(extend.turns.map((t) => t.id)).toEqual(syntheticTurns(6, 7).map((t) => t.id));
  expect(publish.mock.calls[1]![0].count).toBe(12);
  expect(second).toMatchObject({ status: 'ready', mode: 'compacted', summaryRequests: 1 });
  if (second.status === 'ready')
    expect(second.context.turns.map((t) => t.id)).toEqual(syntheticTurns(8, 13).map((t) => t.id));

  const third = await prepareConversationContext(ports, signal());
  expect(third).toMatchObject({ status: 'ready', mode: 'checkpoint', summaryRequests: 0 });
  expect(summarize).toHaveBeenCalledTimes(2);
});

test('a bounded route that fits the whole session sends it verbatim with no summary request', async () => {
  const store = syntheticStore(syntheticTurns(6));
  const { ports, summarize, fitsSummary } = boundedPorts(store, 1, 100_000);
  const result = await prepareConversationContext(ports, signal());
  expect(result).toMatchObject({ status: 'ready', mode: 'full', summaryRequests: 0 });
  expect(summarize).not.toHaveBeenCalled();
  expect(fitsSummary).not.toHaveBeenCalled();
});

test('when not even the oldest turn fits one summary request, nothing is sent and the tail falls back honestly', async () => {
  const store = syntheticStore(syntheticTurns(20));
  const { ports, summarize, publish } = boundedPorts(store, 0);
  const result = await prepareConversationContext(ports, signal());
  expect(summarize).not.toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
  expect(result).toMatchObject({
    status: 'fallback',
    reason: 'over_budget',
    omittedOlderTurns: true,
    summaryRequests: 0,
  });
});

test('a bounded batch that covers every older turn behaves like the unbounded route', async () => {
  const store = syntheticStore(syntheticTurns(20));
  const { ports, summarize } = boundedPorts(store, 16);
  const result = await prepareConversationContext(ports, signal());
  expect(result).toMatchObject({ status: 'ready', mode: 'compacted', summaryRequests: 1 });
  expect(summarize.mock.calls[0]![0].turns).toHaveLength(16);
});

test('a deleted covered turn invalidates a partial checkpoint and the next request starts over', async () => {
  const store = syntheticStore(syntheticTurns(20));
  const { ports, summarize } = boundedPorts(store, 6);
  await prepareConversationContext(ports, signal());
  store.remove('turn-3');
  await prepareConversationContext(ports, signal());
  const restart = summarize.mock.calls[1]![0];
  expect(restart.previousSummary).toBeUndefined();
  expect(restart.turns.map((t) => t.id)).toEqual([
    'turn-1',
    'turn-2',
    'turn-4',
    'turn-5',
    'turn-6',
    'turn-7',
  ]);
});

describe('bounded summary request', () => {
  const bound = { contextWindowTokens: 4096, maxOutputTokens: 1024 };
  function setup() {
    const made = makeProvider(['Synthetic summary.']);
    const { requests } = made;
    // Like the on-device adapter, this stub declares the response-limit control.
    const provider = {
      ...made.provider,
      capabilities: {
        ...made.provider.capabilities,
        requestControls: ['maxOutputTokens' as const],
      },
    };
    const execution = {
      operationRunId: 'synthetic-local-run',
      providerId: provider.id,
      modelId: 'selected-local-model',
      recipient: 'on-device',
      remoteProcessing: false,
      allowedScope: { sourceKinds: [] },
      budget: {
        maxModelCalls: 1,
        maxToolCalls: 0,
        maxResearchCycles: 0,
        maxPayloadBytes: 64 * 1024,
        maxOutputTokens: 1024,
        timeoutMs: 5000,
        maxEvidenceItems: 0,
      },
    };
    const consent = { authorize: jest.fn(async () => 'authorized' as const) };
    return { provider, execution, consent, requests };
  }

  test('carries the response limit and a matching length target, and leaves the remote request unchanged', () => {
    const input = { turns: syntheticTurns(2) };
    const bounded = conversationSummaryRequest(input, bound);
    expect(bounded.maxOutputTokens).toBe(1024);
    expect(bounded.messages[0]).toMatchObject({ role: 'system' });
    // Without a measured room the target is the response limit in Hangul cost.
    expect(JSON.stringify(bounded.messages[0])).toContain('at most 341 characters');
    const remote = conversationSummaryRequest(input);
    expect(remote.maxOutputTokens).toBeUndefined();
    expect(JSON.stringify(remote.messages[0])).toContain('at most about 1,500 words');
  });

  test('a request over the window is never sent; one that fits is', async () => {
    const huge = { turns: syntheticTurns(1).map((t) => ({ ...t, answer: '가'.repeat(4000) })) };
    expect(conversationSummaryFits(huge, bound)).toBe(false);
    const p = setup();
    const summarize = createConversationSummarizer({ ...p, bound });
    await expect(summarize(huge, signal())).resolves.toEqual({ status: 'over_budget' });
    expect(p.requests).toHaveLength(0);
    const small = { turns: syntheticTurns(2) };
    expect(conversationSummaryFits(small, bound)).toBe(true);
    await expect(summarize(small, signal())).resolves.toEqual({
      status: 'summary',
      text: 'Synthetic summary.',
    });
    expect(p.requests).toHaveLength(1);
    expect(p.requests[0]!.maxOutputTokens).toBe(1024);
  });

  test('an adapter without the response-limit control gets no limit field but the same window check', async () => {
    const made = makeProvider(['Synthetic summary.']);
    const p = setup();
    const summarize = createConversationSummarizer({ ...p, provider: made.provider, bound });
    await expect(summarize({ turns: syntheticTurns(2) }, signal())).resolves.toMatchObject({
      status: 'summary',
    });
    expect(made.requests[0]!.maxOutputTokens).toBeUndefined();
  });
});
