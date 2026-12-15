import {
  openConversationToolLoadStore,
  runSyntheticToolCalls,
} from '../testSupport/conversationToolLoadFixture';
import {
  localScreenReads,
  seedSyntheticMemory,
} from '../testSupport/localScreenReads';

jest.mock('@op-engineering/op-sqlite', () => ({}));

const attempts = 8;
// Upper bound for the tool loop to finish one more call; a live loop needs a
// few milliseconds, so this only ends the wait for a cancelled or stalled one.
const toolProgressDeadlineMs = 5_000;

/** Waits until the synthetic Conversation has completed more than `count`
 * tool calls, or the deadline passes; returns the calls completed by then. */
async function callsAfterProgress(calls: () => number, count: number) {
  const deadline = Date.now() + toolProgressDeadlineMs;
  while (calls() <= count && Date.now() < deadline)
    await new Promise(resolve => setTimeout(resolve, 1));
  return calls();
}

/** Runs one production screen read repeatedly while a synthetic Conversation
 * keeps calling tools on the same guarded connection. */
async function readsDuringToolCalls(
  read: (typeof localScreenReads)[number]['read'],
  holdReadMs: number,
) {
  const store = await openConversationToolLoadStore();
  await seedSyntheticMemory(store);
  const tools = runSyntheticToolCalls(store, { holdReadMs });
  try {
    while (tools.calls() < 1)
      await new Promise(resolve => setTimeout(resolve, 1));
    const callsBeforeReads = tools.calls();
    const results: string[] = [];
    for (let i = 0; i < attempts; i++) {
      try {
        results.push(await read(store));
      } catch {
        results.push('failed');
      }
      // Start the next read at a different point of the tool-call cycle.
      await new Promise(resolve => setTimeout(resolve, 1 + (i % 3)));
    }
    // Count progress by completed calls, not by how many fit into the reads:
    // a slow runner may finish every read before the second call completes.
    const calls = await callsAfterProgress(tools.calls, callsBeforeReads);
    return { results, callsBeforeReads, calls };
  } finally {
    await tools.stop();
    await store.f.close();
  }
}

// A tool read held inside its transaction (4 ms) and an unheld one (0 ms):
// the latter keeps a tool-event write pending at almost every screen read.
describe.each([0, 4])('with tool reads held for %s ms', holdReadMs => {
  test.each(localScreenReads.map(screen => [screen.name, screen] as const))(
    '%s shows its committed data while a Conversation keeps calling tools',
    async (_name, screen) => {
      const { results, callsBeforeReads, calls } = await readsDuringToolCalls(
        screen.read,
        holdReadMs,
      );
      expect(results).toEqual(Array(attempts).fill(screen.expected));
      // The Conversation was neither cancelled nor stalled by the reads: it
      // completed another tool call after they started.
      expect(calls).toBeGreaterThan(callsBeforeReads);
      expect(calls).toBeGreaterThan(1);
    },
  );
});
