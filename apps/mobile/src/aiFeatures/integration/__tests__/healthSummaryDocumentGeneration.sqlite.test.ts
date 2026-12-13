// Host SQLite coverage for the private on-device Health Record Summary when a
// returned imported medical document joins the record topics. Synthetic data
// and a scripted model stand-in only; no real model calls.
//
// With OROT_HEALTH_SUMMARY_PROFILE=1 it also prints closed stage names, model
// call counts and host durations in milliseconds (no prompt, value or ID).
// OROT_HEALTH_SUMMARY_MODEL_MS delays each stand-in model call.
import { parseSavedMedicalDocumentContext } from '../../../generatedReports/medicalDocumentReportDisplay';
import { healthSummarySelections as selections } from '../testSupport/healthSummarySelectionReply';
import {
  currentHarnessRecords,
  runHealthSummaryGeneration,
  type FinalReply,
} from '../testSupport/healthSummaryGenerationHarness';

jest.mock('../../../storage/secureDatabase', () => ({
  openLocalStorage: async () =>
    jest
      .requireActual<
        typeof import('../testSupport/healthSummaryGenerationHarness')
      >('../testSupport/healthSummaryGenerationHarness')
      .currentHarnessRecords(),
}));

const env: Record<string, string | undefined> =
  jest.requireActual('node:process').env;
const modelMs = Number(env.OROT_HEALTH_SUMMARY_MODEL_MS ?? 0);

function sections(
  outcome: Awaited<ReturnType<typeof runHealthSummaryGeneration>>['outcome'],
) {
  if ('failure' in outcome) throw new Error(JSON.stringify(outcome.failure));
  return outcome.result.analysis.hypotheses;
}

const providers = ['on-device', 'remote'] as const;

test.each(providers)(
  'records with a returned checkup document are generated, saved and read back (%s)',
  async provider => {
    expect(currentHarnessRecords).toThrow();
    const run = await runHealthSummaryGeneration({
      provider,
      withDocument: true,
      reply: selections,
      modelMs,
    });
    const shown = sections(run.outcome);
    // One record read, one document search, one final answer: no retry.
    expect(run.modelCalls).toBe(3);
    expect(run.stages.finalAttempts).toBe(1);
    expect(
      run.diagnostics.filter(item => item.includes(':validation:')),
    ).toEqual([]);
    const document = shown.find(section =>
      section.title.startsWith('가져온 의료 문서'),
    );
    expect(document?.summary).toBe(
      '검사일 2026-11-25\n종합건강검진 결과 (합성 예시)\n공복혈당 101 mg/dL\nLDL 콜레스테롤 162 mg/dL',
    );
    expect(shown.some(section => section.title === '건강 측정')).toBe(true);
    if ('failure' in run.outcome) return;
    expect(run.outcome.result.analysis.savedSummary).toMatchObject({
      status: 'saved',
    });
    expect(run.saved).toHaveLength(1);
  },
);

test('an exact saved summary lists whole imported documents omitted by the document limit', async () => {
  const run = await runHealthSummaryGeneration({
    provider: 'on-device',
    withDocument: true,
    extraDocuments: { count: 10 },
    reply: selections,
  });
  expect(run.modelCalls).toBe(3);
  expect(run.saved).toHaveLength(1);
  const saved = parseSavedMedicalDocumentContext(
    run.reopened?.medicalDocuments,
  );
  expect(saved?.notices.map(notice => notice.reason)).toEqual(['not_read']);
  const [wholeUnread] = saved!.notices;
  const read = new Set(
    Object.values(saved!.citations).map(entry => entry.title),
  );
  expect(read.size).toBeGreaterThan(0);
  const imported = [
    'synthetic-checkup.pdf',
    ...Array.from({ length: 10 }, (_, i) => `synthetic-overflow-${i}.pdf`),
  ];
  expect(wholeUnread!.documents.map(item => item.title)).toEqual(
    imported.filter(title => !read.has(title)),
  );
  if ('failure' in run.outcome) throw new Error('The summary did not save.');
  const active = run.outcome.result.analysis.savedSummary;
  const reopened = run.restored?.analysis.savedSummary;
  expect(active).toMatchObject({ status: 'saved' });
  expect(reopened).toMatchObject({ status: 'saved' });
  if (active?.status !== 'saved' || reopened?.status !== 'saved')
    throw new Error('The same saved summary could not be opened.');
  expect(reopened.documentNotices).toEqual(active.documentNotices);
  expect(run.deniedRestore).toBeNull();
  expect(active.documentNotices?.[0]).toContain('반영되지 않았어요');
  expect(active.documentNotices?.[0]).toContain(
    wholeUnread!.documents[0]!.title,
  );
  // The persisted notice stays outside the reported evidence sections.
  expect(JSON.stringify(run.outcome.result.analysis.hypotheses)).not.toContain(
    wholeUnread!.documents[0]!.title,
  );

  const cancelled = await runHealthSummaryGeneration({
    provider: 'on-device',
    withDocument: true,
    extraDocuments: { count: 10 },
    cancelBeforeSave: true,
    reply: selections,
  });
  expect(cancelled.saved).toHaveLength(0);
  expect(cancelled.restored).toBeNull();
  expect(JSON.stringify(cancelled.outcome)).not.toContain('documentNotices');
});

test.each(providers)(
  'records without documents keep the two-call source-bound path (%s)',
  async provider => {
    const run = await runHealthSummaryGeneration({
      provider,
      withDocument: false,
      reply: selections,
      modelMs,
    });
    expect(sections(run.outcome).length).toBeGreaterThan(0);
    expect(run.modelCalls).toBe(2);
    expect(run.saved).toHaveLength(1);
  },
);

test.each(providers)(
  'one omitted citation gets one correction, then saves (%s)',
  async provider => {
    let attempts = 0;
    const run = await runHealthSummaryGeneration({
      provider,
      withDocument: true,
      reply: (schema, allowed) => {
        const reply = selections(schema, allowed);
        return attempts++ === 0
          ? { ...reply, citations: reply.citations.slice(0, 1) }
          : reply;
      },
    });
    expect(sections(run.outcome).length).toBeGreaterThan(1);
    expect(run.stages.finalAttempts).toBe(2);
    expect(run.saved).toHaveLength(1);
  },
);

test('both provider adapters show the same sections after the same calls', async () => {
  const runs = [];
  for (const provider of providers)
    runs.push(
      await runHealthSummaryGeneration({
        provider,
        withDocument: true,
        reply: selections,
      }),
    );
  const shown = runs.map(run =>
    sections(run.outcome).map(section => [section.title, section.summary]),
  );
  expect(shown[1]).toEqual(shown[0]);
  expect(runs.map(run => run.modelCalls)).toEqual([3, 3]);
});

test.each(providers)(
  'invalid replies stay hidden and unsaved (%s)',
  async provider => {
    const prose: FinalReply = (_schema, allowed) => ({
      value: {
        sections: [
          {
            title: '요약',
            summary: '혈압은 정상이에요.',
            supportingEvidence: [allowed[0]!],
            contraryEvidence: [],
          },
        ],
      },
      citations: [allowed[0]!],
    });
    const uncited: FinalReply = (schema, allowed) => ({
      ...selections(schema, allowed),
      citations: selections(schema, allowed).citations.slice(0, 1),
    });
    const rewritten: FinalReply = (schema, allowed) => {
      const reply = selections(schema, allowed);
      const value = reply.value as Record<string, Record<string, string>>;
      for (const id of Object.keys(value.documentSummaries ?? {}))
        value.documentSummaries![id] = '공복혈당 99 mg/dL';
      return reply;
    };
    for (const reply of [prose, uncited, rewritten]) {
      const run = await runHealthSummaryGeneration({
        provider,
        withDocument: true,
        reply,
      });
      expect('failure' in run.outcome && run.outcome.failure).toEqual({
        status: 'failure',
        kind: 'validation_failed',
      });
      expect(run.saved).toHaveLength(0);
    }
  },
);

test.each([true, false])(
  'Apple rejects retired or unoffered sources; retired=%s',
  async retired => {
    const run = await runHealthSummaryGeneration({
      provider: 'on-device',
      withDocument: true,
      retireDocumentBeforeReply: retired,
      requestUnavailableMemory: !retired,
      reply: selections,
    });
    expect(run.modelCalls).toBe(retired ? 3 : 1);
    expect(run.outcome).toHaveProperty('failure');
    expect(run.saved).toHaveLength(0);
  },
);

test('stage profile', async () => {
  if (env.OROT_HEALTH_SUMMARY_PROFILE !== '1') return;
  const samples = Number(env.OROT_HEALTH_SUMMARY_SAMPLES ?? 5);
  for (const [provider, withDocument] of providers.flatMap(kind =>
    [false, true].map(value => [kind, value] as const),
  )) {
    const runs: Awaited<ReturnType<typeof runHealthSummaryGeneration>>[] = [];
    for (let index = 0; index < samples; index++)
      runs.push(
        await runHealthSummaryGeneration({
          provider,
          withDocument,
          reply: selections,
          modelMs,
        }),
      );
    const median = (key: keyof (typeof runs)[0]['stages']) => {
      const values = runs.map(run => run.stages[key]).sort((a, b) => a - b);
      return Math.round(values[Math.floor(values.length / 2)]! * 10) / 10;
    };
    console.info(
      JSON.stringify({
        provider,
        scenario: withDocument ? 'records+document' : 'records',
        samples,
        modelMs,
        outcome: runs.map(run =>
          'failure' in run.outcome ? run.outcome.failure : 'saved',
        )[0],
        modelCalls: runs[0]!.modelCalls,
        ms: Object.fromEntries(
          (
            Object.keys(runs[0]!.stages) as (keyof (typeof runs)[0]['stages'])[]
          ).map(key => [key, median(key)]),
        ),
      }),
    );
  }
}, 600_000);
