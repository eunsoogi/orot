import { stockSelectionFixture } from '../testSupport/healthSummarySyntheticSelection';
import { parseSavedMedicalDocumentContext } from '../../../generatedReports/medicalDocumentReportDisplay';
import { isPeriodSummarySource } from '../../../diseaseHypotheses/savedSummaries';

import { providerSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import {
  APPLE_PCC_MODEL_ID,
  APPLE_PCC_PROVIDER_ID,
} from '../../../providers/selection/privateCloudCompute';
import type { createConversationSessions } from '../../../ragConversation/conversationSessions';
import { runHealthSummaryGeneration } from '../testSupport/healthSummaryGenerationHarness';
import { healthSummarySelections } from '../testSupport/healthSummarySelectionReply';
import {
  boundedWindow,
  historicalWindow,
  namedSender,
  now,
  older,
  seed,
  timeZone,
} from '../testSupport/healthSummaryRecentCoverageFixture';

test('named Health Summary preserves each scoped topic without a routine medication section', async () => {
  const loads = stockSelectionFixture();
  const run = await runHealthSummaryGeneration({
    withDocument: false,
    topics: ['measurements'],
    reply: healthSummarySelections,
    scenario: {
      replaceDefaultRecords: seed,
      now,
      timeZone,
      historicalWindow: boundedWindow,
      invoke: namedSender(),
      stockSelection: true,
    },
  });
  if ('failure' in run.outcome)
    throw new Error(JSON.stringify(run.outcome.failure));
  expect(loads()).toBeGreaterThan(0);
  const { result } = run.outcome;
  // This is the explicitly supplied period, not a newly invented default.
  // Bounds straddle fall-back and retain the precise, non-midnight end instant.
  expect(result.reference.window).toEqual(boundedWindow);
  const sections = result.analysis.hypotheses;
  expect(new Set(sections.map(x => x.title))).toEqual(
    new Set(['건강 측정', '활동 기록', '수면 기록']),
  );
  expect(sections.find(x => x.title === '건강 측정')?.summary).toContain(
    '73 count/min',
  );
  expect(sections.find(x => x.title === '건강 측정')?.summary).not.toContain(
    '157',
  );
  expect(sections.find(x => x.title === '활동 기록')?.summary).toContain(
    '3210 걸음',
  );
  expect(sections.find(x => x.title === '수면 기록')?.summary).toContain(
    '150분',
  );
  expect(sections.map(x => x.summary).join('\n')).not.toContain(
    '복용 완료 1건',
  );
  expect(run.reopened?.id).toBe(result.reference.summaryId);
  expect(run.reopened?.analysis.hypotheses.map(x => x.summary)).toEqual(
    sections.map(x => x.summary),
  );
  const durable = run.reopened?.sources.filter(isPeriodSummarySource);
  expect(durable?.map(x => x.scope.topic).sort()).toEqual([
    'activity',
    'measurements',
    'medications',
    'sleep',
    'symptoms', // An empty scanned topic has lineage, never a fabricated section.
  ]);
  expect(
    durable?.every(
      x =>
        JSON.stringify(x.scope.window) ===
        JSON.stringify(result.reference.window),
    ),
  ).toBe(true);
});

test('a protected expanded Summary offers remaining documents and saves the same exact whole-document notices', async () => {
  stockSelectionFixture();
  const run = await runHealthSummaryGeneration({
    withDocument: true,
    extraDocuments: { count: 10, examAt: '2026-11-01T08:00:00.000Z' },
    topics: ['measurements'],
    reply: healthSummarySelections,
    scenario: {
      replaceDefaultRecords: seed,
      now,
      timeZone,
      historicalWindow: boundedWindow,
      invoke: namedSender(),
      stockSelection: true,
    },
  });
  if ('failure' in run.outcome)
    throw new Error(JSON.stringify(run.outcome.failure));
  expect(run.outcome.result.reference.window).toEqual(boundedWindow);
  expect(run.outcome.retry).toBeUndefined();
  const stored = parseSavedMedicalDocumentContext(
    run.reopened?.medicalDocuments,
  );
  const included = new Set(
    Object.values(stored?.citations ?? {}).map(doc => doc.title),
  );
  expect(included.size).toBeGreaterThan(0);
  expect(stored?.notices.map(item => item.reason)).toEqual(['not_read']);
  expect(stored?.notices[0]?.documents.map(doc => doc.title)).toEqual(
    [
      'synthetic-checkup.pdf',
      ...Array.from({ length: 10 }, (_, i) => `synthetic-overflow-${i}.pdf`),
    ].filter(title => !included.has(title)),
  );
  const active = run.outcome.result.analysis.savedSummary;
  const restored = run.restored?.analysis.savedSummary;
  if (active?.status !== 'saved' || restored?.status !== 'saved')
    throw new Error('No exact saved Summary was admitted.');
  expect(active.documentNotices?.[0]).toContain('반영되지 않았어요');
  expect(restored.documentNotices).toEqual(active.documentNotices);
  expect(run.deniedRestore).toBeNull();
  expect(
    run.reopened?.sources
      .filter(isPeriodSummarySource)
      .map(row => row.scope.topic)
      .sort(),
  ).toEqual(['activity', 'measurements', 'medications', 'sleep', 'symptoms']);
});

test('unowned typed request keeps its accepted explicit measurement period instead of taking shortcut scope', async () => {
  const run = await runHealthSummaryGeneration({
    withDocument: false,
    topics: ['measurements'],
    reply: healthSummarySelections,
    scenario: { replaceDefaultRecords: seed, now, timeZone, historicalWindow },
  });
  if ('failure' in run.outcome)
    throw new Error(JSON.stringify(run.outcome.failure));
  expect(run.outcome.result.reference.window).toEqual(historicalWindow);
  expect(run.outcome.result.analysis.hypotheses.map(x => x.title)).toEqual([
    '건강 측정',
  ]);
});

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

test.each(['cancel-route', 'clear-selection', 'switch-model'] as const)(
  'a pending topic cannot publish after retirement: %s',
  async mode => {
    stockSelectionFixture();
    let store: ReturnType<typeof createConversationSessions> | undefined;
    let counts = 0;
    const run = await runHealthSummaryGeneration({
      withDocument: false,
      topics: ['measurements'],
      reply: healthSummarySelections,
      scenario: {
        replaceDefaultRecords: seed,
        now,
        timeZone,
        historicalWindow: boundedWindow,
        stockSelection: true,
        invoke: namedSender(value => {
          store = value;
        }),
        read:
          read =>
          async (...args) => {
            counts++;
            const item = await read(...args);
            if (counts === 1) {
              if (mode === 'cancel-route')
                store?.cancel(store.getSnapshot().activeId);
              else if (mode === 'clear-selection')
                await providerSelectionStore.clear();
              else
                await providerSelectionStore.save({
                  providerId: APPLE_PCC_PROVIDER_ID,
                  modelId: APPLE_PCC_MODEL_ID,
                });
            }
            return item;
          },
      },
    });
    expect(counts).toBe(1);
    expect(run.outcome).toEqual({
      failure: { status: 'failure', kind: 'cancelled' },
    });
    expect(run.saved).toEqual([]);
  },
);

test('named shortcut with no positive local selection witness preserves stock narrow read and result', async () => {
  const run = await runHealthSummaryGeneration({
    withDocument: false,
    topics: ['measurements'],
    reply: healthSummarySelections,
    scenario: {
      replaceDefaultRecords: seed,
      now,
      timeZone,
      historicalWindow: boundedWindow,
      invoke: namedSender(),
    },
  });
  if ('failure' in run.outcome)
    throw new Error(JSON.stringify(run.outcome.failure));
  expect(run.outcome.result.reference.window).toEqual(boundedWindow);
  expect(run.outcome.result.analysis.hypotheses.map(x => x.title)).toEqual([
    '건강 측정',
  ]);
  expect(
    run.reopened?.sources.filter(isPeriodSummarySource).map(x => x.scope.topic),
  ).toEqual(['measurements']);
});
