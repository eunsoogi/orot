// Mounted synthetic SQLite tests for private Summary with imported documents.
import { profileHealthSummaryGeneration } from '../testSupport/healthSummaryGenerationProfile';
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
      reopen: true,
      modelMs,
    });
    const shown = sections(run.outcome);
    // The legacy budget splits the same evidence into three typed writers.
    expect(run.modelCalls).toBe(provider === 'remote' ? 4 : 6);
    expect(run.stages.finalAttempts).toBe(provider === 'remote' ? 1 : 3);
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
    expect(run.reopened?.id).toBe(run.saved[0]?.id);
    expect(
      Object.values(
        parseSavedMedicalDocumentContext(run.reopened?.medicalDocuments)
          ?.citations ?? {},
      ).map(citation => citation.title),
    ).toContain('synthetic-checkup.pdf');
  },
);
test('an exact saved summary lists whole imported documents omitted by the document limit', async () => {
  const run = await runHealthSummaryGeneration({
    provider: 'on-device',
    withDocument: true,
    extraDocuments: { count: 10 },
    reply: selections,
  });
  expect(run.requestStages.slice(0, 3)).toEqual([
    'lookup',
    'lookup',
    'readiness',
  ]);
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
  // The stage chain writes each observed topic and admitted document once.
  expect(run.stages.finalAttempts).toBe(read.size + 2);
  expect(run.modelCalls).toBe(3 + run.stages.finalAttempts);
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
  'records without documents keep the private source-bound path (%s)',
  async provider => {
    const run = await runHealthSummaryGeneration({
      provider,
      withDocument: false,
      reply: selections,
      modelMs,
    });
    expect(sections(run.outcome).length).toBeGreaterThan(0);
    // Each route reads once and explicitly closes research. At 4096 the two
    // observed topics require separate typed writers; both retain one answer.
    expect(run.modelCalls).toBe(provider === 'remote' ? 3 : 4);
    expect(run.saved).toHaveLength(1);
  },
);
test('one omitted citation in the ordinary remote writer gets one correction', async () => {
  let attempts = 0;
  const run = await runHealthSummaryGeneration({
    provider: 'remote',
    withDocument: true,
    reply: (schema, allowed) => {
      const reply = selections(schema, allowed);
      expect(reply.citations.length).toBeGreaterThan(1);
      return attempts++ === 0
        ? { ...reply, citations: reply.citations.slice(1) }
        : reply;
    },
  });
  expect(sections(run.outcome).length).toBeGreaterThan(1);
  expect(run.stages.finalAttempts).toBe(2);
  expect(attempts).toBe(2);
  expect(run.saved).toHaveLength(1);
});
test('both providers show the same sections while the narrow route uses per-source writes', async () => {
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
  expect(runs.map(run => run.stages.finalAttempts)).toEqual([3, 1]);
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
      citations: selections(schema, allowed).citations.slice(1),
    });
    const rewritten: FinalReply = (schema, allowed) => {
      const reply = selections(schema, allowed);
      const value = reply.value as Record<string, Record<string, string>>;
      for (const id of Object.keys(value.documentSummaries ?? {}))
        value.documentSummaries![id] = '공복혈당 99 mg/dL';
      return reply;
    };
    for (const [problem, reply] of [
      ['prose', prose],
      ['uncited', uncited],
      ['rewritten', rewritten],
    ] as const) {
      const run = await runHealthSummaryGeneration({
        provider,
        withDocument: true,
        reply,
      });
      if (!('failure' in run.outcome))
        throw new Error(`Saved an invalid ${problem} response.`);
      expect(run.outcome.failure).toEqual({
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
    expect(run.modelCalls).toBe(retired ? 4 : 1);
    expect(run.outcome).toHaveProperty('failure');
    expect(run.saved).toHaveLength(0);
  },
);
test('stage profile', async () => {
  if (env.OROT_HEALTH_SUMMARY_PROFILE !== '1') return;
  const samples = Number(env.OROT_HEALTH_SUMMARY_SAMPLES ?? 5);
  await profileHealthSummaryGeneration(providers, samples, modelMs);
}, 600_000);
