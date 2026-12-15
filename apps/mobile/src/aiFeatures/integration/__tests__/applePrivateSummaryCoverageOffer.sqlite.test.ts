import type { TaskResponderInput } from '@orot/agent-runtime';
import { APPLE_PROVIDER_ID, APPLE_PCC_PROVIDER_ID } from '@orot/provider-apple';
import { reference } from '../../../diseaseHypotheses/taskTestSupport';
import { localOnlyHealthSummaryTask } from '../localOnlyHealthSummaryTask';
import type { JsonObject } from '@orot/model-runtime';
import { t } from '../../../i18n';
import { createChatGPTSelectionOptions } from '../../../providers/selection/options';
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

test.each([
  ['on-device', false],
  ['on-device', true],
  ['remote', false],
  ['remote', true],
] as const)(
  '%s only offers a provable optional note on the saved path; document=%s',
  async (provider, withDocument) => {
    const offers: boolean[] = [];
    const run = await runHealthSummaryGeneration(
      {
        provider,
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
                value: {
                  ...(reply.value as JsonObject),
                  coverageNotes: [note],
                },
              }
            : reply;
        },
      },
      true,
    );
    if ('failure' in run.outcome)
      throw new Error(
        JSON.stringify([
          run.outcome.failure,
          run.requestStages,
          run.diagnostics,
        ]),
      );
    expect(offers).toEqual(
      provider === 'on-device' && withDocument
        ? [false, false, false]
        : [!withDocument],
    );
    expect(run.requestStages.filter(stage => stage === 'lookup')).toHaveLength(
      withDocument ? 2 : 1,
    );
    expect(run.stages.finalAttempts).toBe(offers.length);
    expect(run.saved).toHaveLength(1);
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

test.each(['on-device', 'remote'] as const)(
  '%s rejects a fabricated note even when the offered schema excludes it',
  async provider => {
    const offers: boolean[] = [];
    const run = await runHealthSummaryGeneration({
      withDocument: true,
      provider,
      reply: (schema, allowed) => {
        offers.push(noteOffered(schema));
        const reply = healthSummarySelections(schema, allowed);
        return {
          ...reply,
          value: { ...(reply.value as JsonObject), coverageNotes: [note] },
        };
      },
    });
    expect(offers).not.toHaveLength(0);
    expect(offers.every(offer => !offer)).toBe(true);
    expect(run.outcome).toMatchObject({
      failure: { kind: 'validation_failed' },
    });
    expect(run.saved).toHaveLength(0);
    if (provider === 'remote')
      expect(
        run.diagnostics.filter(item => item.endsWith(':task_summary_coverage')),
      ).toHaveLength(2);
  },
);

test.each([
  ['no evidence', undefined, 'sections'],
  ['raw personal record', '합성 기록', 'sections'],
  [
    'synthetic imported document',
    'medical_document: ' +
      JSON.stringify({
        title: '합성 문서',
        examDateStatus: 'user_confirmed',
        examDate: '2026-01-30',
        lines: ['합성 기록 한 줄'],
      }),
    'documentSummaries',
  ],
  [
    'structured measurement',
    'health_context: ' +
      JSON.stringify({
        topic: 'measurements',
        calendarDays: 30,
        quantities: [
          {
            concept: 'blood_pressure_systolic',
            unit: 'mmHg',
            sensorSeries: 1,
            meanOfRecordedDailyMeans: 121,
            recordedDays: 29,
            sampleCount: 60,
            latest: { amount: 124, occurredAt: '2026-01-30T10:00:00Z' },
          },
        ],
      }),
    'recordSummaries',
  ],
] as const)(
  'shared private Summary schema is identical for %s',
  (_, content, key) => {
    const input: TaskResponderInput = {
      request: '합성 기간의 건강 기록',
      evidence: {
        items:
          content === undefined
            ? []
            : [{ ...reference, evidenceId: 'synthetic', content }],
        coverage: [],
        conflicts: [],
      },
    };
    const [chatGPT] = createChatGPTSelectionOptions('synthetic-account', [
      { slug: 'synthetic-model', displayName: 'Synthetic model' },
    ]);
    const schemas = [
      APPLE_PROVIDER_ID,
      APPLE_PCC_PROVIDER_ID,
      chatGPT!.provider.id,
    ].map(provider => {
      const task = localOnlyHealthSummaryTask(provider);
      if (!task.createResultSchema) throw new Error('Missing result schema.');
      return task.createResultSchema(input);
    });
    expect(schemas[0]?.properties).toHaveProperty(key);
    expect(schemas[1]).toEqual(schemas[0]);
    expect(schemas[2]).toEqual(schemas[0]);
  },
);
