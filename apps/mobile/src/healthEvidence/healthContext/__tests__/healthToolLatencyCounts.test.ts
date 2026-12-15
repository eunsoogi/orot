import {
  HEALTH_TOOL_FIXTURE_ROOT,
  runHealthToolCalls,
  withSyntheticHealthDatabase,
  type HealthToolCallResult,
} from '../testSupport/healthToolLatency/healthToolLatency';
import { HEALTH_TOOL_STAGES } from '../testSupport/healthToolLatency/healthToolTimeline';

const { existsSync } = require('node:fs') as {
  existsSync(path: string): boolean;
};

jest.setTimeout(120_000);

/** Counts of one default health record tool call on the 30-day synthetic
 * fixture. Wall time is never asserted here; the host benchmark
 * (pnpm --filter @orot/mobile run bench:health-tool) reports it. A change that
 * removes repeated work, such as one read per call, updates these counts. */
const expectedFirstCall = {
  transactions: 2,
  readTransactions: 1,
  topicReads: 1,
  sqlStatements: 21,
  generationReads: 10,
  calendarEnumerations: 1,
  cacheDecisions: { new_key: 5, committed_hit: 5 },
  aggregateStatements: {
    medications: 1,
    // The combined pass covers activity and measurements.
    quantities_measurements: 1,
    heart_rate_workout_overlap: 1,
    sleep: 1,
    symptoms: 2,
  },
};

function expectWholeCall(result: HealthToolCallResult) {
  expect(Object.keys(result.stageMs)).toEqual([...HEALTH_TOOL_STAGES]);
  const sum = HEALTH_TOOL_STAGES.reduce(
    (total, stage) => total + result.stageMs[stage],
    0,
  );
  expect(sum).toBeCloseTo(result.totalMs, 6);
  expect(result.itemCount).toBe(5);
  // Diagnostics stay closed tokens: no dates, counts, values or identifiers.
  for (const token of result.diagnosticTokens)
    expect(token).toMatch(/^[a-z_]+:[a-z_]+$/);
}

test('counts one default tool call and a second identical call on the small synthetic fixture', async () => {
  let fixture = '';
  const [run, repeat] = await withSyntheticHealthDatabase(
    30,
    async (database, rows, directory) => {
      fixture = directory;
      expect(directory.startsWith(HEALTH_TOOL_FIXTURE_ROOT)).toBe(true);
      expect(rows).toEqual({
        health_observations: 21_240,
        medication_definitions: 3,
        dose_events: 60,
        symptom_entries: 10,
      });
      return [
        await runHealthToolCalls(database),
        await runHealthToolCalls(database),
      ];
    },
  );
  // Fixture files are removed after the run.
  expect(existsSync(fixture)).toBe(false);
  expectWholeCall(run.first);
  expectWholeCall(run.second);
  expect(run.first.counts).toMatchObject(expectedFirstCall);
  // The same reader and window owner are already prepared, so the second
  // call runs only its four one-time setup statements fewer.
  expect(run.second.counts).toMatchObject({
    ...expectedFirstCall,
    sqlStatements: 17,
  });
  // Reject a separate activity query or an extra cache miss on either call.
  for (const result of [run.first, run.second]) {
    expect(result.counts.aggregateStatements).toEqual(
      expectedFirstCall.aggregateStatements,
    );
    expect(result.counts.cacheDecisions).toEqual(
      expectedFirstCall.cacheDecisions,
    );
  }
  // Each phase of the shared read is observed.
  for (const phase of [
    'context_preparation',
    'context_transaction_wait',
    'context_calendar',
    'context_quantities',
    'context_medications',
    'context_sleep',
    'context_symptoms',
  ])
    expect(run.first.diagnosticTokens).toContain(`data:${phase}_completed`);
  // The fixture and the production calculation are deterministic.
  expect(repeat.first.outputSha256).toBe(run.first.outputSha256);
  expect(repeat.second.outputSha256).toBe(run.second.outputSha256);
  expect(repeat.first.counts).toEqual(run.first.counts);
  expect(repeat.second.counts).toEqual(run.second.counts);
});
