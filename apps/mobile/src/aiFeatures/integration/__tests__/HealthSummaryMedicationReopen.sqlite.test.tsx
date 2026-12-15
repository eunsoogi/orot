import { render, screen } from '@testing-library/react-native';
import type { JsonObject } from '@orot/model-runtime';
import { createRecordRepository, type runMigrations } from '@orot/storage';
import {
  importedDoseEvent,
  medicationDefinition,
} from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { HealthSummaryCard } from '../../../ragConversation/HealthSummaryCard';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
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

const observed = '합성 복용약';
const registration = '합성 등록약';
function deterministicMedication(separator: string) {
  return [
    `집계 기간 2026-11-20 ~ 2026-12-05 (UTC)${separator}일부 날짜는 하루 중 일부만 포함.`,
    ...[registration, observed].map(
      (name, count) =>
        name +
        ': ' +
        [
          '건강 앱에 등록된 약',
          `복용 완료 ${count}건`,
          '건너뜀 0건',
          '기타 복약 기록 0건',
          `복약 기록 ${count}일.`,
        ].join(separator),
    ),
  ].join('\n');
}

async function seedMedication(database: Parameters<typeof runMigrations>[0]) {
  await createRecordRepository(database).transaction(async writer => {
    const at = '2026-11-24T01:00:00.000Z';
    await writer.put('medication_definition', {
      ...medicationDefinition('medication-1', at),
      displayText: observed,
    });
    await writer.put('medication_definition', {
      ...medicationDefinition('outside-catalog', at),
      medicationConceptIdentifier: 'HKMedication.synthetic.registration',
      displayText: registration,
    });
    await writer.put('dose_event', {
      ...importedDoseEvent('synthetic-observed-dose', at, 'taken'),
      ingestedAt: at,
    });
  });
}

test.each([
  { version: 'legacy', separator: ' · ', custom: false },
  { version: 'legacy', separator: ' · ', custom: true },
  { version: 'current', separator: ', ', custom: false },
  { version: 'current', separator: ', ', custom: true },
])(
  '$version deterministic medication-only section is omitted only when exact (custom=$custom)',
  async ({ separator, custom }) => {
    const body =
      deterministicMedication(separator) +
      (custom ? '\n합성 사용자·문장.' : '');
    const run = await runHealthSummaryGeneration({
      reply: healthSummarySelections,
      withDocument: false,
      extraDocuments: { count: 0 },
      seedAdditionalRecords: seedMedication,
      scenario: {
        acquireStorage: async database => {
          const storage = createSymptomSummaryStorage(database);
          return {
            ...storage,
            append: async (saved, signal) => {
              const source = saved.sources.find(
                candidate =>
                  'kind' in candidate &&
                  candidate.kind === 'health_context_period' &&
                  candidate.scope.topic === 'medications',
              );
              if (!source)
                throw new Error('Missing synthetic medication citation.');
              const [kept] = saved.analysis.hypotheses;
              if (!kept)
                throw new Error('Missing synthetic observed measurement.');
              await storage.append(
                {
                  ...saved,
                  analysis: {
                    ...saved.analysis,
                    hypotheses: [
                      ...saved.analysis.hypotheses,
                      {
                        ...kept,
                        title: '복용약',
                        summary: body,
                        supportingEvidence: [source.reference],
                        contraryEvidence: [],
                        uncertainty: '',
                        missingData: [],
                      },
                    ],
                  },
                },
                signal,
              );
            },
          };
        },
      },
    });
    if ('failure' in run.outcome || !run.restored)
      throw new Error('Expected a protected reopened synthetic Summary.');
    expect(run.requestStages).toEqual([
      'lookup',
      'readiness',
      'source-selector',
      'source-selector',
      'source-selector',
    ]);
    expect(run.reopened?.analysis.hypotheses.at(-1)?.summary).toBe(body);
    expect(
      run.restored.analysis.hypotheses.some(
        section => section.summary === body,
      ),
    ).toBe(custom);
    expect(
      run.restored.analysis.hypotheses.some(
        section => section.title === '건강 측정',
      ),
    ).toBe(true);
    await render(
      <HealthSummaryCard
        result={run.restored}
        onOpenSource={jest.fn()}
        onLinkError={jest.fn()}
      />,
    );
    expect(Boolean(screen.queryByText('복용약'))).toBe(custom);
  },
);

test('a model cannot inject mixed medication-and-measurement prose into the private selector result', async () => {
  const run = await runHealthSummaryGeneration({
    withDocument: false,
    seedAdditionalRecords: seedMedication,
    reply: (schema, allowed) => {
      const correct = healthSummarySelections(schema, allowed);
      return {
        ...correct,
        value: {
          ...(correct.value as JsonObject),
          sections: [
            {
              title: '건강 측정',
              summary: '합성 심박 72회와 합성 복용약 복용 완료 1건.',
              supportingEvidence: [...correct.citations],
              contraryEvidence: [],
              uncertaintyNotes: [],
              missingData: [],
            },
          ],
        },
      };
    },
  });
  expect(run.outcome).toMatchObject({ failure: { kind: 'validation_failed' } });
  expect(run.saved).toEqual([]);
});
