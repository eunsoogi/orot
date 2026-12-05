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
    return { results, calls: tools.calls() };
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
      const { results, calls } = await readsDuringToolCalls(
        screen.read,
        holdReadMs,
      );
      expect(results).toEqual(Array(attempts).fill(screen.expected));
      // The Conversation was neither cancelled nor stalled by the reads.
      expect(calls).toBeGreaterThan(1);
    },
  );
});
