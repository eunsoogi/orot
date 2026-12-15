import { fireEvent, render, within } from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import {
  healthObservation,
  importedDoseEvent,
  medicationDefinition,
} from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { HealthSummaryCard } from '../../../ragConversation/HealthSummaryCard';
import { computedTopicChoices } from '../../../diseaseHypotheses/computedTopicChoices';
import { renderStatisticChoices } from '../../../diseaseHypotheses/computedStatisticChoice';
import { summaryProseForDisplay } from '../../../diseaseHypotheses/summaryPartialEvidence';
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

test('new mounted Summary omits routine medication prose and preserves exact evidence lineage', async () => {
  const names = ['합성 등록약 가', '합성 등록약 나', '합성 등록약 다'];
  const at = '2026-11-24T01:00:00.000Z';
  const run = await runHealthSummaryGeneration({
    withDocument: false,
    reopen: true,
    reply: healthSummarySelections,
    seedAdditionalRecords: async database => {
      const records = createRecordRepository(database);
      await records.transaction(async writer => {
        for (const [index, name] of names.entries())
          await writer.put('medication_definition', {
            ...medicationDefinition(`catalog-only-${index}`, at),
            medicationConceptIdentifier: `HKMedication.synthetic.catalog-${index}`,
            displayText: name,
          });
        await writer.put('medication_definition', {
          ...medicationDefinition('medication-1', at),
          displayText: '합성 실제 복약',
        });
        await writer.put('dose_event', {
          ...importedDoseEvent('synthetic-taken', at, 'taken'),
          ingestedAt: at,
        });
        await writer.put('dose_event', {
          ...importedDoseEvent('synthetic-skipped', at, 'skipped'),
          ingestedAt: at,
        });
        // Verify unrelated observed categories are still included, with exact attribution.
        await writer.put('health_observation', {
          ...healthObservation('measure-exact', 'heart_rate', at),
          value: { kind: 'quantity', amount: 73, unit: 'count/min' },
          ingestedAt: at,
        });
      });
    },
  });
  if ('failure' in run.outcome)
    throw new Error(JSON.stringify([run.outcome.failure, run.diagnostics]));
  expect(run.requestStages).toEqual([
    'lookup',
    'readiness',
    'source-selector',
    'source-selector',
    'source-selector',
  ]);
  const result = run.outcome.result;
  const body = result.analysis.hypotheses
    .map(section => section.summary)
    .join(' ');
  expect(
    result.analysis.hypotheses.map(section => section.title),
  ).not.toContain('복용약');
  for (const name of [...names, '합성 실제 복약'])
    expect(body).not.toContain(name);
  expect(body).not.toMatch(/복용 완료|건너뜀|복약 기록/u);
  const measurement = result.analysis.hypotheses.find(
    section => section.title === '건강 측정',
  );
  const activity = result.analysis.hypotheses.find(
    section => section.title === '활동 기록',
  );
  expect(measurement?.summary).toMatch(/심박/u);
  expect(activity?.summary).toMatch(/걸음/u);
  expect(run.saved).toHaveLength(1);
  const reopened = run.reopened!;
  expect(reopened.id).toBe(result.reference.summaryId);
  const retainedMeasurement = reopened.analysis.hypotheses.find(
    section => section.title === '건강 측정',
  )!;
  const retainedReference = retainedMeasurement.supportingEvidence[0];
  expect(reopened.sources).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: 'health_context_period',
        scope: {
          kind: 'health_context_period',
          version: 1,
          topic: 'medications',
          window: result.reference.window,
        },
      }),
    ]),
  );
  const open = jest.fn();
  const bodies = (sections: typeof result.analysis.hypotheses) =>
    sections.map(section => [section.title, section.summary]);
  expect(bodies(reopened.analysis.hypotheses)).toEqual(
    bodies(result.analysis.hypotheses),
  );
  const ui = await render(
    <HealthSummaryCard
      result={{ ...result, analysis: reopened.analysis }}
      testIDPrefix="summary-probe"
      onOpenSource={open}
      onLinkError={jest.fn()}
    />,
  );
  // The archive keeps its exact period annotation; the mounted reader omits
  // that annotation, but still displays every approved count and source label.
  const historicalAnnotation = '일부 날짜는 하루 중 일부만 포함';
  expect(retainedMeasurement.summary).toContain(historicalAnnotation);
  const card = within(ui.getByTestId('health-summary-card'));
  await card.findByText(summaryProseForDisplay(measurement!.summary));
  await card.findByText(summaryProseForDisplay(activity!.summary));
  expect(card.queryByText(historicalAnnotation, { exact: false })).toBeNull();
  const index = reopened.analysis.hypotheses.findIndex(
    section => section.title === '건강 측정',
  );
  fireEvent.press(ui.getByTestId(`summary-probe-section-${index}-citation-0`));
  expect(open).toHaveBeenCalledWith(retainedReference);
});

test.each(['status', 'dose_history'])(
  'one explicitly selected registered medication stays visible (%s)',
  choice => {
    const choices = computedTopicChoices({
      topic: 'medications',
      medications: [
        {
          name: '합성 단독 등록약',
          source: 'healthkit_registration',
          taken: 0,
          skipped: 0,
          otherDoseRecords: 0,
          daysWithDoseRecords: 0,
        },
      ],
    });
    expect(renderStatisticChoices({}, choices)).toBeUndefined();
    expect(renderStatisticChoices({ m0: choice }, choices)).toBe(
      '건강 앱에 등록된 약: 합성 단독 등록약.',
    );
  },
);

test('a long catalog cannot block observed doses, other topics, or a saved source link', async () => {
  const names = Array.from(
    { length: 24 },
    (_, index) => `합성 등록 ${index + 1} ${'긴이름'.repeat(25)}`,
  );
  const at = '2026-11-24T01:00:00.000Z';
  const run = await runHealthSummaryGeneration(
    {
      withDocument: false,
      reopen: true,
      reply: healthSummarySelections,
      seedAdditionalRecords: async database => {
        const records = createRecordRepository(database);
        await records.transaction(async writer => {
          for (const [index, name] of names.entries())
            await writer.put('medication_definition', {
              ...medicationDefinition(`catalog-overflow-${index}`, at),
              medicationConceptIdentifier: `HKMedication.synthetic.overflow-${index}`,
              displayText: name,
            });
          await writer.put('medication_definition', {
            ...medicationDefinition('medication-1', at),
            displayText: '합성 관측 복약',
          });
          await writer.put('dose_event', {
            ...importedDoseEvent('catalog-overflow-taken', at, 'taken'),
            ingestedAt: at,
          });
        });
      },
    },
    true,
  );
  if ('failure' in run.outcome)
    throw new Error(
      JSON.stringify([run.outcome.failure, run.diagnostics, run.requestStages]),
    );
  const { result } = run.outcome;
  const retained = run.reopened!;
  expect(
    retained.analysis.hypotheses.some(section => section.title === '건강 측정'),
  ).toBe(true);
  const prose = retained.analysis.hypotheses
    .map(section => section.summary)
    .join(' ');
  expect(
    retained.analysis.hypotheses.map(section => section.title),
  ).not.toContain('복용약');
  expect(prose).not.toMatch(/합성 관측 복약|합성 등록|복용 완료/u);
  expect(retained.sources).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: 'health_context_period',
        scope: expect.objectContaining({
          topic: 'medications',
          window: result.reference.window,
        }),
      }),
    ]),
  );
});

test('a period with only routine medication evidence uses the existing no-evidence outcome', async () => {
  const at = '2026-11-24T01:00:00.000Z';
  const run = await runHealthSummaryGeneration({
    withDocument: false,
    topics: ['medications'],
    reply: healthSummarySelections,
    scenario: {
      replaceDefaultRecords: async database => {
        await createRecordRepository(database).transaction(async writer => {
          await writer.put('medication_definition', {
            ...medicationDefinition('medication-1', at),
            displayText: '합성 복용약',
          });
          await writer.put('dose_event', {
            ...importedDoseEvent('routine-only', at, 'taken'),
            ingestedAt: at,
          });
        });
      },
    },
  });
  expect(run.outcome).toEqual({ failure: { status: 'no_evidence' } });
  expect(run.saved).toEqual([]);
});
