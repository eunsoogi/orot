import { stockSelectionFixture } from '../testSupport/healthSummarySyntheticSelection';
import { runHealthSummaryGeneration } from '../testSupport/healthSummaryGenerationHarness';
import { healthSummarySelections } from '../testSupport/healthSummarySelectionReply';
import {
  boundedWindow,
  namedSender,
  now,
  seed,
  timeZone,
} from '../testSupport/healthSummaryRecentCoverageFixture';

test('named expanded shortcut rejects an omitted required source and saves nothing', async () => {
  stockSelectionFixture();
  let omissionReplies = 0;
  const run = await runHealthSummaryGeneration({
    withDocument: false,
    topics: ['measurements'],
    reply: schema => {
      const selected = healthSummarySelections(schema);
      const [missing, ...citations] = selected.citations;
      if (!missing) throw new Error('Expected a required source.');
      // The bounded writer may expose one exact source at a time. Emptying
      // that partition must reject the entire expanded Summary, not save it.
      const value = selected.value as {
        recordSummaries: Record<string, unknown>;
      };
      const all = value.recordSummaries;
      const recordSummaries = Object.fromEntries(
        Object.entries(all).filter(([id]) => id !== missing),
      );
      if (
        !Object.hasOwn(all, missing) ||
        Object.hasOwn(recordSummaries, missing)
      )
        throw new Error('The required source was not actually omitted.');
      omissionReplies++;
      return { value: { ...value, recordSummaries }, citations };
    },
    scenario: {
      replaceDefaultRecords: seed,
      now,
      timeZone,
      historicalWindow: boundedWindow,
      invoke: namedSender(),
      stockSelection: true,
    },
  });
  expect(omissionReplies).toBeGreaterThan(0);
  expect(run.outcome).toEqual({
    failure: { status: 'failure', kind: 'validation_failed' },
  });
  expect(run.saved).toEqual([]);
  expect(run.reopened).toBeNull();
});
