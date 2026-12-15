import { defaultVisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';
import { loadVisitQuestionsContext } from '../visitQuestionsContextLoader';
import { runVisitQuestionWorkflow } from '../../../agent/visitQuestions/workflow';
import {
  preparedContext,
  makeProvider,
  selectedOption,
} from '../../../agent/visitQuestions/testSupport/workflowFixtures';
import { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import {
  healthObservation,
  medicationDefinition,
} from '../../../../../../packages/storage/__tests__/localQueryTestSupport';

jest.mock('../visitQuestionsContextLoader', () => ({
  loadVisitQuestionsContext: jest.fn(),
}));
jest.mock('../../../agent/visitQuestions/workflow', () => ({
  runVisitQuestionWorkflow: jest.fn(),
}));
test('retains an actual period coverage gap in the review screen instead of losing it at the route boundary', async () => {
  const context = preparedContext();
  const tool = {
    id: 'local-health-context',
    sourceKind: 'personal_record' as const,
    execution: 'local_read_only' as const,
    description: 'Synthetic bounded period',
    inputSchema: { type: 'object' as const },
    parseInput: () => ({}),
    search: async () => ({
      items: [],
      coverage: [
        {
          sourceKind: 'personal_record' as const,
          searchedSourceIds: [],
          gaps: ['topic_result_limit_reached'],
          truncated: true,
          resultLimit: 1,
          returnedCount: 0,
        },
      ],
      conflicts: [],
    }),
  };
  jest.mocked(loadVisitQuestionsContext).mockResolvedValue({
    prepareUpcomingVisitQuestionContext: async () => ({
      ...context,
      healthContextTool: tool,
      saveReviewedQuestions: jest.fn(),
    }),
  } as never);
  jest.mocked(runVisitQuestionWorkflow).mockImplementation(async input => {
    await input.prepared.healthContextTool!.search({
      operationRunId: 'synthetic',
      operationKey: 'period',
      input: {},
      allowedScope: { sourceKinds: ['personal_record'] },
      resultLimit: 1,
      maxPayloadBytes: 32768,
      signal: new AbortController().signal,
    });
    return {
      status: 'ready',
      questions: [],
      memoryStatus: 'not_searched',
    } as never;
  });
  const { provider } = makeProvider([]);
  const { selection, option } = selectedOption(provider);
  const result = await defaultVisitQuestionRouteOperations.generate({
    appointment: context.appointment,
    selectedAi: {
      status: 'ready',
      selection,
      option,
      provider,
      modelId: selection.modelId,
      remoteProcessing: true,
      recipient: 'Synthetic account',
    },
    confirmConsent: async () => true,
    signal: new AbortController().signal,
  });
  expect(result).toMatchObject({
    status: 'ready',
    caveats: expect.arrayContaining([
      'incomplete_coverage',
      'truncated_results',
    ]),
  });
});
test.each([
  ['measurements', 'complete_sensor_catalog', undefined, false],
  ['medications', 'complete_medication_catalog', undefined, false],
  [
    'sleep',
    'unsupported_sleep',
    'unsupported_sleep_categories_excluded_from_duration',
    false,
  ],
  ['measurements', 'ordinary_measurements', undefined, false],
] as const)(
  'preserves %s summary coverage and explicit detail for %s',
  async (topic, scenario, limitation, truncated) => {
    jest.useFakeTimers({ now: Date.parse('2026-10-05T12:00:00Z') });
    const f = await visitHealthFixture(topic);
    try {
      if (scenario === 'complete_sensor_catalog') {
        for (let index = 0; index < 13; index++) {
          const row = healthObservation(
            `sensor-${index}`,
            'heart_rate',
            '2026-10-01T03:00:00Z',
          );
          await f.records.put('health_observation', {
            ...row,
            provenance: {
              ...row.provenance,
              source: {
                system: 'healthkit',
                sourceIdentifier: `com.example.sensor${index}`,
              },
            },
          });
        }
      } else if (scenario === 'complete_medication_catalog') {
        for (let index = 0; index < 33; index++)
          await f.records.put(
            'medication_definition',
            medicationDefinition(`catalog-${index}`, '2026-09-01T00:00:00Z'),
          );
      } else if (limitation) {
        await f.records.put('health_observation', {
          ...healthObservation(
            'unknown-sleep',
            'HKCategoryTypeIdentifierSleepAnalysis',
            '2026-10-01T03:00:00Z',
          ),
          endedAt: '2026-10-01T04:00:00Z',
          value: { kind: 'text', text: '999' },
        });
      }
      const report = await f.read(f.report.window, [topic]);
      expect(report.limitations).toEqual(limitation ? [limitation] : []);
      if (scenario === 'complete_sensor_catalog')
        expect(report.quantities).toHaveLength(14);
      if (scenario === 'complete_medication_catalog')
        expect(report.medications).toHaveLength(34);
      jest.mocked(loadVisitQuestionsContext).mockResolvedValue({
        prepareUpcomingVisitQuestionContext: async () => ({
          ...f.prepared,
          saveReviewedQuestions: jest.fn(),
        }),
      } as never);
      jest.mocked(runVisitQuestionWorkflow).mockImplementation(async input => {
        const tool = input.prepared.healthContextTool!;
        const request = {
          operationRunId: 'synthetic',
          operationKey: 'actual-period',
          executionLimits: 'unbounded' as const,
          input: { topics: [topic] },
          allowedScope: { sourceKinds: ['personal_record'] as const },
          resultLimit: 1,
          maxPayloadBytes: 32768,
          signal: new AbortController().signal,
        };
        const batch = await tool.search(request);
        if ('status' in batch)
          throw new Error('Expected actual computed facts.');
        expect(batch.coverage[0]?.gaps).toEqual(limitation ? [limitation] : []);
        expect(batch.coverage[0]?.truncated).toBe(truncated);
        // A compact result accounts for omitted series; a new scoped detail read
        // uses the same protected reader and does not relabel missing data.
        const facts = JSON.parse(
          batch.items[0]!.content.replace(/^health_context: /, ''),
        );
        if (scenario === 'complete_sensor_catalog') {
          expect(
            facts.quantities.every(
              (row: { concept: string }) => row.concept === 'heart_rate',
            ),
          ).toBe(true);
          expect(facts.quantities).toHaveLength(2);
          expect(facts.omittedSensorSeriesByConcept).toEqual([
            { concept: 'heart_rate', count: 12 },
          ]);
        }
        if (scenario === 'complete_medication_catalog')
          expect(
            facts.medications.length + (facts.omittedCatalogOnlyProfiles ?? 0),
          ).toBe(34);
        if (
          scenario === 'complete_sensor_catalog' ||
          scenario === 'complete_medication_catalog'
        ) {
          const detail = await tool.search({
            ...request,
            operationKey: 'actual-period-detail',
            input: { topics: [topic], detail: 'weekly' },
          });
          if ('status' in detail)
            throw new Error('Expected authorized detail.');
          const full = JSON.parse(
            detail.items[0]!.content.replace(/^health_context: /, ''),
          );
          if (scenario === 'complete_sensor_catalog')
            expect(full.quantities).toHaveLength(14);
          else expect(full.medications).toHaveLength(34);
          expect(detail.coverage[0]?.truncated).toBe(false);
        }
        return {
          status: 'ready',
          questions: [],
          memoryStatus: 'not_searched',
        } as never;
      });
      const { provider } = makeProvider([]);
      const { selection, option } = selectedOption(provider);
      const result = await defaultVisitQuestionRouteOperations.generate({
        appointment: f.prepared.appointment,
        selectedAi: {
          status: 'ready',
          selection,
          option,
          provider,
          modelId: selection.modelId,
          remoteProcessing: true,
          recipient: 'Synthetic account',
        },
        confirmConsent: async () => true,
        signal: new AbortController().signal,
      });
      expect(result).toMatchObject({
        status: 'ready',
        caveats: limitation
          ? truncated
            ? [
                'incomplete_coverage',
                'truncated_results',
                'public_search_unsupported',
              ]
            : ['incomplete_coverage', 'public_search_unsupported']
          : ['public_search_unsupported'],
      });
    } finally {
      f.close();
      jest.useRealTimers();
    }
  },
);
