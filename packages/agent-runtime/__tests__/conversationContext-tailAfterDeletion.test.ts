import { prepareConversationContext, type ConversationContextResult } from '../src';
import { syntheticPorts, syntheticStore, syntheticTurns } from './conversationContext-fixtures';

const signal = () => new AbortController().signal;

/**
 * The verbatim tail is always the latest four remaining eligible turns, and a
 * summary covers exactly the turns before it: no overlap and no gap.
 */
function expectLatestFourVerbatim(
  result: ConversationContextResult,
  store: ReturnType<typeof syntheticStore>,
) {
  expect(result.status).not.toBe('unavailable');
  if (result.status === 'unavailable') return;
  const remaining = store.ids();
  const ids = result.context.turns.map((turn) => turn.id);
  expect(ids.length).toBeGreaterThanOrEqual(4);
  expect(ids).toEqual(remaining.slice(-ids.length));
  if (result.context.summary === undefined) return;
  const saved = store.checkpoints.get('route-a');
  expect(saved?.summary).toBe(result.context.summary);
  expect([...(saved?.prefix.entries.map((entry) => entry.id) ?? []), ...ids]).toEqual(remaining);
}

// A 20-turn session over budget is summarized as turns 1 to 16 plus 17 to 20.
const positions = [
  ['inside the verbatim tail', 'turn-19'],
  ['at the first verbatim turn', 'turn-17'],
  ['at the last summarized turn', 'turn-16'],
  ['inside the summary range', 'turn-5'],
] as const;

test.each(positions)(
  'a deletion %s while summarizing keeps the latest four verbatim',
  async (_where, id) => {
    const store = syntheticStore(syntheticTurns(20));
    const { ports } = syntheticPorts(store, {
      budgetBytes: 2400,
      summarize: (input) => {
        store.remove(id);
        return { status: 'summary', text: `Summary of ${input.turns.length}` };
      },
    });
    const result = await prepareConversationContext(ports, signal());
    expect(JSON.stringify(result)).not.toContain(`"${id}"`);
    expectLatestFourVerbatim(result, store);
  },
);

test.each(positions)(
  'a deletion %s before reuse keeps the latest four verbatim',
  async (_where, id) => {
    const store = syntheticStore(syntheticTurns(20));
    const { ports } = syntheticPorts(store, { budgetBytes: 2400 });
    expect(await prepareConversationContext(ports, signal())).toMatchObject({ mode: 'compacted' });
    store.remove(id);
    const result = await prepareConversationContext(ports, signal());
    expect(JSON.stringify(result)).not.toContain(`"${id}"`);
    expectLatestFourVerbatim(result, store);
  },
);

test('transcript parts give way when the latest four alone exceed the budget; typed turns do not', async () => {
  const typed = syntheticTurns(4);
  const parts = typed.map((turn) => ({ ...turn, transcriptPart: true as const }));
  const budgetBytes = JSON.stringify({ turns: parts.slice(-2) }).length;
  const run = (turns: typeof typed) =>
    prepareConversationContext(
      syntheticPorts(syntheticStore(turns), { budgetBytes }).ports,
      signal(),
    );
  expect(await run(parts)).toMatchObject({
    status: 'fallback',
    omittedOlderTurns: true,
    context: { turns: parts.slice(-2) },
  });
  expect(await run(typed)).toMatchObject({
    omittedOlderTurns: false,
    context: { turns: typed },
  });
  // Once a typed turn follows, it stays even when the parts before it must go.
  const [last] = syntheticTurns(1, 5);
  const crowded = [...parts, { ...last!, answer: 'a'.repeat(budgetBytes) }];
  expect(await run(crowded)).toMatchObject({ context: { turns: crowded.slice(-1) } });
});
