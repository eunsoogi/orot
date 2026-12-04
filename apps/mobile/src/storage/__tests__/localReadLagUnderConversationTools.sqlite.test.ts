import { measureLocalReadLag } from '../testSupport/localReadLagBench';
import {
  localScreenReads,
  seedSyntheticMemory,
} from '../testSupport/localScreenReads';

jest.mock('@op-engineering/op-sqlite', () => ({}));

declare const process: { env: Record<string, string | undefined> };
declare const console: { log(...values: unknown[]): void };

// Same synthetic workload with and without a concurrent tool-calling
// Conversation. Set OROT_DB_CONTENTION_REPORT=1 to print the measured numbers.
test.each([false, true])(
  'screen reads complete with their data (concurrent tool calls: %s)',
  async tools => {
    const result = await measureLocalReadLag({
      tools,
      reads: localScreenReads,
      rounds: 6,
      holdReadMs: 4,
      seed: seedSyntheticMemory,
    });
    if (process.env.OROT_DB_CONTENTION_REPORT)
      console.log(JSON.stringify(result));
    for (const screen of Object.values(result.screens))
      expect(screen.failures).toBe(0);
    if (tools) expect(result.toolCalls).toBeGreaterThan(1);
  },
);
