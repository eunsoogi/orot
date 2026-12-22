import type {
  LanguageModelProvider,
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import { providerSuccess } from '@orot/model-runtime';
import { appDataReads } from '../../../conversationTools/appDataReads';
import {
  HEALTH_PATTERN_CATALOG,
  healthPatternPlanFor,
  type HealthPatternPlan,
} from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { createPatternRecommendations } from '../healthPatternRecommendations';
import { healthPatternTimeRange } from '../healthPatternSharedTools';
import type { AiFeatureLocalData } from '../localData';
import type { requireSelectedAi } from '../provider';
import { localData, memoryRecord } from '../testSupport/featureServiceFixtures';
import {
  modelReply,
  modelToolCall,
  observedHealthPatternTools,
  wireToolNames,
} from '../testSupport/healthPatternToolsFixture';

/** Two available catalog plans and a third real plan that uses only their
 * axes. The schema offers the third, but the period has no data for it. */
function plansSharingAxes() {
  for (const eligible of HEALTH_PATTERN_CATALOG)
    for (const novel of HEALTH_PATTERN_CATALOG) {
      if (novel.id <= eligible.id) continue;
      const pick = <K extends keyof HealthPatternPlan>(key: K) => [
        eligible[key],
        novel[key],
      ];
      for (const exposure of pick('exposure'))
        for (const outcome of pick('outcome'))
          for (const alignment of pick('alignment'))
            for (const group of pick('group')) {
              const ineligible = healthPatternPlanFor(
                exposure,
                outcome,
                alignment,
                group,
              );
              if (
                ineligible &&
                ineligible.id !== eligible.id &&
                ineligible.id !== novel.id &&
                ineligible.group !== 'observed_nights' &&
                eligible.group !== 'observed_nights' &&
                novel.group !== 'observed_nights'
              )
                return { eligible, novel, ineligible };
            }
    }
  throw new Error('The catalog has no plan sharing two plans’ axes.');
}

function suggestionFixture(data: AiFeatureLocalData) {
  const { eligible, novel, ineligible } = plansSharingAxes();
  const tuple = (plan: HealthPatternPlan) => ({
    exposure: plan.exposure,
    outcome: plan.outcome,
    alignment: plan.alignment,
    group: plan.group,
  });
  const generate = jest.fn(
    async (
      _request: LanguageModelRequest,
      _options?: Parameters<LanguageModelProvider['generate']>[1],
    ) =>
      modelReply({
        type: 'result',
        value: {
          plans: [tuple(ineligible), tuple(novel), tuple(eligible)],
        },
        citations: [],
      }),
  );
  generate.mockResolvedValueOnce(
    modelToolCall(appDataReads.memory, '기억 내용'),
  );
  const provider: LanguageModelProvider = {
    kind: 'language-model',
    id: 'fixture',
    displayName: 'fixture',
    capabilities: {
      inputTypes: ['text'],
      streaming: false,
      structuredOutput: false,
      toolCalling: true,
      requestControls: ['maxOutputTokens'],
    },
    generate,
  };
  const selected: ReturnType<typeof requireSelectedAi> = {
    status: 'ready',
    selection: { providerId: provider.id, modelId: 'fixture-model' },
    option: {
      provider,
      modelId: 'fixture-model',
      displayName: provider.displayName,
      availability: { status: 'available' },
      privacyBoundary: 'on-device',
    },
    provider,
    modelId: 'fixture-model',
    recipient: 'fixture-recipient',
    remoteProcessing: false,
    onDeviceSelectionWitness: {
      isCurrent: () => true,
      subscribe: () => () => {},
    },
  };
  const observed = observedHealthPatternTools(data);
  const service = createPatternRecommendations(
    {
      async authorize() {
        return 'authorized';
      },
    },
    async () => selected,
    observed.source,
    () => () => true,
    {
      readCommittedHealthPatternSummary: async () => ({
        status: 'unavailable',
      }),
      confirmPreparedHealthPatternSummary: async () => true,
    },
  );
  const window = {
    fromInclusive: '2026-01-01T00:00:00.000Z',
    toExclusive: '2026-02-01T00:00:00.000Z',
    timeZone: 'UTC',
  };
  const availability = (planId: string, pairs: number) => ({
    planId,
    comparablePairs: pairs,
    selectedReferenceCount: pairs * 2,
    lowerCount: pairs / 2,
    upperCount: pairs / 2,
    coverage: 'comparable' as const,
  });
  const recommend = () =>
    service.recommendHealthPatterns({
      isCurrent: () => true,
      signal: new AbortController().signal,
      summary: {
        status: 'ready',
        window,
        availability: [
          availability(eligible.id, 8),
          availability(novel.id, 10),
        ],
      },
    });
  return { recommend, generate, observed, window, eligible, novel, ineligible };
}

test('the suggestion step uses a shared read in the selected period and still rejects an ineligible plan', async () => {
  // The second entry is dated after the selected period.
  const f = suggestionFixture(
    localData([memoryRecord(1), memoryRecord(40)]).data,
  );
  const plans = await f.recommend();
  expect(f.generate).toHaveBeenCalledTimes(2);
  expect(wireToolNames(f.generate.mock.calls[0]?.[0])).toEqual(
    f.observed.built[0],
  );
  expect(wireToolNames(f.generate.mock.calls[0]?.[0])).toContain(
    appDataReads.memory,
  );
  // The shared memory read returned the synthetic entry from this period.
  expect(f.observed.returned).toEqual([1]);
  expect(f.observed.scopes).not.toHaveLength(0);
  for (const scope of f.observed.scopes)
    expect(scope.timeRange).toEqual(healthPatternTimeRange(f.window));
  expect(plans.map(plan => plan.id).sort()).toEqual(
    [f.novel.id, f.eligible.id].sort(),
  );
  expect(plans.map(plan => plan.id)).not.toContain(f.ineligible.id);
});

test('recommendations do not stop after three model calls or request an artificial 384 token maximum', async () => {
  const fixture = suggestionFixture(localData([memoryRecord(1)]).data);
  fixture.generate.mockReset();
  for (let index = 0; index < 4; index++)
    fixture.generate.mockResolvedValueOnce(
      providerSuccess<LanguageModelResponse>({
        text: '',
        toolCalls: [
          {
            id: 'suggest-read-' + index,
            name: appDataReads.memory,
            arguments: { query: '기억 ' + index },
          },
        ],
        finishReason: 'tool_calls',
      }),
    );
  fixture.generate.mockResolvedValueOnce(
    modelReply({
      type: 'result',
      value: {
        plans: [
          {
            exposure: fixture.novel.exposure,
            outcome: fixture.novel.outcome,
            alignment: fixture.novel.alignment,
            group: fixture.novel.group,
          },
        ],
      },
      citations: [],
    }),
  );
  const result = await fixture.recommend();
  expect(fixture.generate).toHaveBeenCalledTimes(5);
  expect(
    fixture.generate.mock.calls.every(
      ([request]) => request.maxOutputTokens !== 384,
    ),
  ).toBe(true);
  expect(result.map(plan => plan.id)).toContain(fixture.novel.id);
});
