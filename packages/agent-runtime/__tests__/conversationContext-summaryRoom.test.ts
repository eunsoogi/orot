import {
  MIN_CONVERSATION_SUMMARY_ROOM_TOKENS,
  conversationSummaryRequest,
  estimatedMessagesTokens,
  prepareConversationContext,
  type ConversationContextPorts,
  type ConversationContextTurn,
} from '../src';
import { syntheticPorts, syntheticStore, syntheticTurns } from './conversationContext-fixtures';

/**
 * A bounded route first measures the room that the latest four turns leave in
 * its history budget. Below the named minimum no summary call is made, so a
 * summary that could never travel with the verbatim tail is never paid for.
 */
const signal = () => new AbortController().signal;

/** The room port returns what the latest four leave (`room`) and, as an app
 * would, the summary text target less a fixed message cost. */
const MESSAGE_COST = 12;

function roomPorts(store: ReturnType<typeof syntheticStore>, room: () => number, n = 6) {
  const made = syntheticPorts(store, { budgetBytes: 2400 });
  const summaryRoom = jest.fn((_latest: readonly ConversationContextTurn[]) => ({
    room: room(),
    summaryTokens: room() - MESSAGE_COST,
  }));
  const fitsSummary = jest.fn((input: { turns: readonly unknown[] }) => input.turns.length <= n);
  const ports: ConversationContextPorts = { ...made.ports, fitsSummary, summaryRoom };
  return { ...made, ports, summaryRoom, fitsSummary };
}

test('the named minimum room is 256 estimated tokens', () => {
  expect(MIN_CONVERSATION_SUMMARY_ROOM_TOKENS).toBe(256);
});

test('below the minimum room no summary call is made and the latest four turns fall back with the notice', async () => {
  const store = syntheticStore(syntheticTurns(20));
  const { ports, summarize, publish, summaryRoom, fitsSummary } = roomPorts(
    store,
    () => MIN_CONVERSATION_SUMMARY_ROOM_TOKENS - 1,
  );
  for (let send = 0; send < 3; send++) {
    const result = await prepareConversationContext(ports, signal());
    expect(result).toMatchObject({
      status: 'fallback',
      reason: 'no_summary_room',
      omittedOlderTurns: true,
      summaryRequests: 0,
    });
    if (result.status === 'fallback') {
      expect(result.context.summary).toBeUndefined();
      expect(result.context.turns.slice(-4).map((t) => t.id)).toEqual(
        syntheticTurns(4, 17).map((t) => t.id),
      );
    }
  }
  expect(summarize).not.toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
  expect(fitsSummary).not.toHaveBeenCalled();
  // The room is measured against exactly the latest four turns.
  expect(summaryRoom.mock.calls[0]![0].map((t) => t.id)).toEqual(
    syntheticTurns(4, 17).map((t) => t.id),
  );
});

test('a catch-up step is also skipped once the latest four turns leave too little room', async () => {
  const store = syntheticStore(syntheticTurns(20));
  let room = 900;
  const { ports, summarize } = roomPorts(store, () => room);
  const first = await prepareConversationContext(ports, signal());
  expect(first).toMatchObject({ status: 'fallback', reason: 'catching_up' });
  expect(summarize).toHaveBeenCalledTimes(1);
  room = MIN_CONVERSATION_SUMMARY_ROOM_TOKENS - 1;
  const second = await prepareConversationContext(ports, signal());
  expect(second).toMatchObject({
    status: 'fallback',
    reason: 'no_summary_room',
    omittedOlderTurns: true,
    summaryRequests: 0,
  });
  expect(summarize).toHaveBeenCalledTimes(1);
});

test('the summary input carries the text target derived from the room', async () => {
  const store = syntheticStore(syntheticTurns(20));
  const { ports, summarize, fitsSummary } = roomPorts(store, () => 600);
  await prepareConversationContext(ports, signal());
  expect(summarize.mock.calls[0]![0].summaryTokens).toBe(600 - MESSAGE_COST);
  for (const [input] of fitsSummary.mock.calls)
    expect((input as { summaryTokens?: number }).summaryTokens).toBe(600 - MESSAGE_COST);
});

test.each([
  [MIN_CONVERSATION_SUMMARY_ROOM_TOKENS - 1, 0],
  [MIN_CONVERSATION_SUMMARY_ROOM_TOKENS, 1],
  [MIN_CONVERSATION_SUMMARY_ROOM_TOKENS + 1, 1],
])('a room of %i left by the latest four turns makes %i summary calls', async (room, calls) => {
  const store = syntheticStore(syntheticTurns(20));
  const { ports, summarize } = roomPorts(store, () => room);
  await prepareConversationContext(ports, signal());
  expect(summarize).toHaveBeenCalledTimes(calls);
});

test('a route without a room port keeps the unbounded behavior', async () => {
  const store = syntheticStore(syntheticTurns(20));
  const { ports, summarize } = syntheticPorts(store, { budgetBytes: 2400 });
  await prepareConversationContext(ports, signal());
  expect(summarize.mock.calls[0]![0].summaryTokens).toBeUndefined();
});

describe('bounded summary length', () => {
  const bound = { contextWindowTokens: 4096, maxOutputTokens: 1024 };

  test('the request asks for characters derived from the room, never a fixed word count', () => {
    const request = conversationSummaryRequest(
      { turns: syntheticTurns(2), summaryTokens: 900 },
      bound,
    );
    const instruction = JSON.stringify(request.messages[0]);
    expect(instruction).toContain('at most 300 characters');
    expect(instruction).not.toContain('words');
    expect(request.maxOutputTokens).toBe(1024);
  });

  test('a Hangul summary of the asked length costs no more than the room under the shared estimate', () => {
    for (const room of [256, 600, 1024, 1747]) {
      const request = conversationSummaryRequest(
        { turns: syntheticTurns(1), summaryTokens: room },
        bound,
      );
      const asked = Number(
        /at most (\d+) characters/.exec(JSON.stringify(request.messages[0]))![1],
      );
      const summary = '가'.repeat(asked);
      // The summary travels as one message; the room already excludes its
      // fixed per-message cost.
      const cost = estimatedMessagesTokens([{ role: 'user', content: summary }]);
      const overhead = estimatedMessagesTokens([{ role: 'user', content: '' }]);
      expect(cost - overhead).toBeLessThanOrEqual(room);
    }
  });

  test('the remote request keeps its existing word target', () => {
    const remote = conversationSummaryRequest({ turns: syntheticTurns(2) });
    expect(JSON.stringify(remote.messages[0])).toContain('at most about 1,500 words');
  });
});
