import { isPeriodSummarySource } from '../../../diseaseHypotheses/savedSummaries';
import { stockSelectionFixture } from '../testSupport/healthSummarySyntheticSelection';
import { runHealthSummaryGeneration } from '../testSupport/healthSummaryGenerationHarness';
import { healthSummarySelections } from '../testSupport/healthSummarySelectionReply';
import {
  boundedWindow,
  namedSender,
  now,
  older,
  seed,
  timeZone,
} from '../testSupport/healthSummaryRecentCoverageFixture';

test('named shortcut without a positively selected period keeps its default dates and covers every populated topic', async () => {
  stockSelectionFixture();
  const results: { titles: string[]; topics: string[]; window: unknown }[] = [];
  // Only the first tool topics differ; the request and default bounds are identical.
  for (const topics of [
    ['measurements'],
    ['measurements', 'activity', 'sleep'],
    ['measurements'],
  ]) {
    const run = await runHealthSummaryGeneration({
      withDocument: false,
      topics,
      reply: healthSummarySelections,
      scenario: {
        replaceDefaultRecords: seed,
        now,
        timeZone,
        invoke: namedSender(),
        stockSelection: true,
      },
    });
    if ('failure' in run.outcome)
      throw new Error(JSON.stringify(run.outcome.failure));
    expect(run.saved).toHaveLength(1);
    const { window } = run.outcome.result.reference;
    // The default period is unchanged; no new date is adopted.
    expect(window.fromInclusive).toBe(older);
    expect(window.toExclusive).toBe(now);
    expect(run.reopened?.id).toBe(run.outcome.result.reference.summaryId);
    const durable = run.reopened?.sources.filter(isPeriodSummarySource) ?? [];
    expect(
      durable.every(
        x => JSON.stringify(x.scope.window) === JSON.stringify(window),
      ),
    ).toBe(true);
    results.push({
      titles: run.reopened!.analysis.hypotheses.map(x => x.title).sort(),
      topics: durable.map(x => x.scope.topic).sort(),
      window,
    });
  }
  expect(new Set(results[0].titles)).toEqual(
    new Set(['건강 측정', '활동 기록', '수면 기록']),
  );
  expect(results[0].topics).toEqual([
    'activity',
    'measurements',
    'medications',
    'sleep',
    'symptoms',
  ]);
  expect(results[1]).toEqual(results[0]);
  expect(results[2]).toEqual(results[0]);
});

test('named shortcut without a period and without records stays a true no-data result', async () => {
  stockSelectionFixture();
  const run = await runHealthSummaryGeneration({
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
  });
  expect(run.outcome).toEqual({ failure: { status: 'insufficient' } });
  expect(run.saved).toEqual([]);
});

test('explicit typed measurement-only request stays narrow in the same bounded window', async () => {
  stockSelectionFixture();
  const run = await runHealthSummaryGeneration({
    withDocument: false,
    topics: ['measurements'],
    reply: healthSummarySelections,
    scenario: {
      replaceDefaultRecords: seed,
      now,
      timeZone,
      historicalWindow: boundedWindow,
      invoke: service =>
        service(
          { question: '이 기간의 건강 측정 수치만 요약해 주세요.' },
          new AbortController().signal,
        ),
      stockSelection: true,
    },
  });
  if ('failure' in run.outcome)
    throw new Error(JSON.stringify(run.outcome.failure));
  expect(run.reopened?.analysis.hypotheses.map(x => x.title)).toEqual([
    '건강 측정',
  ]);
  expect(
    run.reopened?.sources.filter(isPeriodSummarySource).map(x => x.scope.topic),
  ).toEqual(['measurements']);
});
