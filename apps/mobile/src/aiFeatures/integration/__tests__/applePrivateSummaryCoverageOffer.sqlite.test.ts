import type { JsonObject } from '@orot/model-runtime';
import { t } from '../../../i18n';
import { SUMMARY_SYMPTOM_COVERAGE_NOTE as note } from '../../../diseaseHypotheses/summaryCoverageNotes';
import { runHealthSummaryGeneration } from '../testSupport/healthSummaryGenerationHarness';
import { healthSummarySelections } from '../testSupport/healthSummarySelectionReply';

jest.mock('../../../storage/secureDatabase', () => ({
  openLocalStorage: async () =>
    jest
      .requireActual<
        typeof import('../testSupport/healthSummaryGenerationHarness')
      >('../testSupport/healthSummaryGenerationHarness')
      .currentHarnessRecords(),
}));

const noteOffered = (schema: JsonObject) =>
  Object.hasOwn(
    ((schema.properties as JsonObject).value as JsonObject)
      .properties as JsonObject,
    'coverageNotes',
  );

test.each([true, false])(
  'Apple only offers a provable optional note on the actual saved path; with document=%s',
  async withDocument => {
    const offers: boolean[] = [];
    const run = await runHealthSummaryGeneration({
      provider: 'on-device',
      withDocument,
      topics: withDocument ? undefined : ['measurements'],
      reply: (schema, allowed) => {
        const reply = healthSummarySelections(schema, allowed);
        const offer = noteOffered(schema);
        offers.push(offer);
        // Exercise a model that fills the optional enum if its schema offers it.
        return offer
          ? {
              ...reply,
              value: { ...(reply.value as JsonObject), coverageNotes: [note] },
            }
          : reply;
      },
    });
    expect(offers).toEqual([!withDocument]);
    expect(run.modelCalls).toBe(withDocument ? 3 : 2);
    expect(run.saved).toHaveLength(1);
    if ('failure' in run.outcome) throw new Error('Expected saved summary.');
    const sections = run.outcome.result.analysis.hypotheses;
    expect(sections.some(section => section.title === '건강 측정')).toBe(true);
    expect(
      sections.some(section => section.title.startsWith('가져온 의료 문서')),
    ).toBe(withDocument);
    expect(
      sections.some(section =>
        section.uncertainty.includes(
          t('diseaseHypotheses.summaryCoverageNote'),
        ),
      ),
    ).toBe(!withDocument);
  },
);

test('Apple still rejects a fabricated note even if the offered schema excludes it', async () => {
  const offers: boolean[] = [];
  const run = await runHealthSummaryGeneration({
    withDocument: true,
    provider: 'on-device',
    reply: (schema, allowed) => {
      offers.push(noteOffered(schema));
      const reply = healthSummarySelections(schema, allowed);
      return {
        ...reply,
        value: { ...(reply.value as JsonObject), coverageNotes: [note] },
      };
    },
  });
  expect(offers).toEqual([false, false]);
  expect(run.outcome).toMatchObject({ failure: { kind: 'validation_failed' } });
  expect(run.saved).toHaveLength(0);
  expect(
    run.diagnostics.filter(item => item.endsWith(':task_summary_coverage')),
  ).toHaveLength(2);
});
