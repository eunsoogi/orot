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

test('named Health Summary covers every eligible topic within the same exact admitted period', async () => {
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
    new Set(['건강 측정', '활동 기록', '수면 기록', '복용약']),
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
  expect(sections.find(x => x.title === '복용약')?.summary).toContain(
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

test('named shortcut without a positively selected period does not adopt a new date or broaden its selection', async () => {
  stockSelectionFixture();
  const run = await runHealthSummaryGeneration({
    withDocument: false,
    topics: ['measurements'],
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
  expect(run.outcome.result.reference.window.fromInclusive).toBe(older);
  expect(run.outcome.result.reference.window.toExclusive).toBe(now);
  expect(run.outcome.result.analysis.hypotheses.map(x => x.title)).toEqual([
    '건강 측정',
  ]);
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

test('named expanded shortcut rejects an omitted required source and saves nothing', async () => {
  stockSelectionFixture();
  let omissionReplies = 0;
  const run = await runHealthSummaryGeneration({
    withDocument: false,
    topics: ['measurements'],
    reply: schema => {
      const selected = healthSummarySelections(schema);
      const [missing, ...citations] = selected.citations;
      if (!missing || !citations.length)
        throw new Error('Expected multiple required sources.');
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
