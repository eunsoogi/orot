import { stockSelectionFixture } from '../testSupport/healthSummarySyntheticSelection';
import { runHealthSummaryGeneration } from '../testSupport/healthSummaryGenerationHarness';
import { healthSummarySelections } from '../testSupport/healthSummarySelectionReply';
import {
  namedSender,
  now,
  timeZone,
} from '../testSupport/healthSummaryRecentCoverageFixture';

test('named shortcut without a period and without records reaches bounded no-data settlement', async () => {
  stockSelectionFixture();
  const run = await runHealthSummaryGeneration(
    {
      withDocument: false,
      topics: ['measurements'],
      reply: healthSummarySelections,
      scenario: {
        replaceDefaultRecords: async () => {},
        now,
        timeZone,
        invoke: namedSender(),
        stockSelection: true,
      },
    },
    true,
  );
  if (
    'failure' in run.outcome &&
    run.outcome.failure.status !== 'insufficient'
  ) {
    throw new Error(
      JSON.stringify([run.outcome.failure, run.requestStages, run.diagnostics]),
    );
  }
  expect(run.outcome).toEqual({ failure: { status: 'insufficient' } });
  expect(run.saved).toEqual([]);
});
