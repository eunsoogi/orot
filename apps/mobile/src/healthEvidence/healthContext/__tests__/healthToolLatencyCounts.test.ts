import { formatHealthToolLatencyReport } from '../testSupport/healthToolLatency/healthToolLatencyReport';
import {
  HEALTH_TOOL_FIXTURE_ROOT,
  runHealthToolCalls,
  withSyntheticHealthDatabase,
  type HealthToolCallResult,
} from '../testSupport/healthToolLatency/healthToolLatency';
import {
  HEALTH_TOOL_STAGES,
  healthToolCallTimeline,
} from '../testSupport/healthToolLatency/healthToolTimeline';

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
  // Five initial topic hits and the five independent same-turn freshness
  // reads must all use the original committed period, including its cutoff.
  expect(run.first.counts.aggregateStatements).toEqual(
    expectedFirstCall.aggregateStatements,
  );
  expect(run.first.counts.cacheDecisions).toEqual(
    expectedFirstCall.cacheDecisions,
  );
  expect(run.second.counts.aggregateStatements).toEqual({});
  expect(run.second.counts.cacheDecisions).toEqual({ committed_hit: 10 });
  expect(run.second.counts).toMatchObject({
    transactions: 1,
    readTransactions: 0,
    topicReads: 1,
    sqlStatements: 8,
    generationReads: 6,
    calendarEnumerations: 0,
  });
  expect(run.second.outputSha256).toBe(run.first.outputSha256);
  const summary = formatHealthToolLatencyReport(
    [{ days: 30, rows: { health_observations: 21_240 }, runs: [run, repeat] }],
    {},
  );
  expect(summary).toContain('| aggregate statements | 0 |');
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

test('attributes cache-hit work after the generation check without hiding freshness SQL', () => {
  const mark = (at: number, token: string) => ({
    kind: 'mark' as const,
    at,
    token,
  });
  const result = healthToolCallTimeline(
    [
      mark(1, 'data:context_preparation_started'),
      mark(2, 'data:context_preparation_completed'),
      mark(3, 'data:context_generation_started'),
      mark(4, 'data:context_generation_completed'),
      mark(5, 'report_cache_committed_hit:completed'),
      { kind: 'sql', from: 6, to: 7, generation: true, rows: 1 },
    ],
    0,
    10,
    ['sleep'],
    0,
  );
  expect(result.stageMs).toMatchObject({
    period_resolution: 1,
    preparation: 1,
    generation_checks: 2,
    post_read_javascript: 5,
    other: 1,
  });
});
