import { syntheticHealthPatternTools } from '../testSupport/healthPatternToolsFixture';
import type { ExecutionConsentPort } from '@orot/agent-runtime';
import { createSettingsConsentAuthorization } from '../../../agent/execution/settingsConsentAuthorization';
import { markSettingsOnlyExecutionConsent } from '../../../agent/execution/settingsOnlyExecutionConsent';
import { conversationSettingsPermissions } from '../../../agent/execution/conversationSettingsPermissions';
import type { SettingsConsentGrant } from '../../../agent/execution/settingsConsentGrant';
import {
  providerSuccess,
  type LanguageModelProvider,
  type LanguageModelRequest,
  type LanguageModelResponse,
} from '@orot/model-runtime';
import {
  HEALTH_PATTERN_CATALOG,
  healthPatternPlanFor,
} from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { prepareHealthPatternQuestion } from '../../../routes/overview/healthPatternQuestionLabels';
import { createPatternRecommendations } from '../healthPatternRecommendations';
import type { requireSelectedAi } from '../provider';
const deterministic = HEALTH_PATTERN_CATALOG[0]!;
const novel = healthPatternPlanFor(
  'first-recorded-meal-clock',
  'steps',
  'same_civil_day',
  'earlier_vs_later_observed',
)!;
function makePlan({
  exposure,
  outcome,
  alignment,
  group,
}: typeof deterministic) {
  return { exposure, outcome, alignment, group };
}
function example(
  remoteProcessing = false,
  settings?: ExecutionConsentPort,
  questionAst?: readonly string[],
  limits?: { selected?: number; adapter?: number; native?: true },
) {
  const native = { isCurrent: () => true, subscribe: () => () => {} };
  const generate = jest.fn(
    async (
      _request: LanguageModelRequest,
      _options?: Parameters<LanguageModelProvider['generate']>[1],
    ) =>
      providerSuccess<LanguageModelResponse>({
        text: JSON.stringify({
          type: 'result',
          value: {
            plans: [
              { ...makePlan(novel), questionAst },
              makePlan(deterministic),
              makePlan(novel),
            ],
          },
          citations: [],
        }),
        toolCalls: [],
        finishReason: 'complete',
      }),
  );
  const modelId = 'fixture-model';
  const provider: LanguageModelProvider = {
    kind: 'language-model',
    id: 'fixture',
    displayName: 'fixture',
    capabilities: {
      inputTypes: ['text'],
      streaming: false,
      structuredOutput: false,
      toolCalling: false,
      requestControls: ['maxOutputTokens'],
      contextWindowTokens: limits?.adapter,
    },
    generate,
  };
  const selected: ReturnType<typeof requireSelectedAi> = {
    status: 'ready',
    selection: { providerId: provider.id, modelId },
    option: {
      provider,
      modelId,
      displayName: provider.displayName,
      availability: { status: 'available' },
      contextWindowTokens: limits?.selected,
      nativeContextAdmission: limits?.native,
      privacyBoundary: remoteProcessing
        ? 'selected-context-remote'
        : 'on-device',
    },
    provider,
    modelId,
    recipient: 'fixture-recipient',
    remoteProcessing,
    onDeviceSelectionWitness: native,
  };
  let current = true;
  const service = createPatternRecommendations(
    settings ?? { authorize: () => Promise.reject(Error('No new prompt')) },
    async () => selected,
    syntheticHealthPatternTools(),
    () => () => current,
    {
      readCommittedHealthPatternSummary: async () => ({
        status: 'unavailable',
      }),
      confirmPreparedHealthPatternSummary: async () => current,
    },
  );
  const recommend = (isCurrent = () => current) =>
    service.recommendHealthPatterns({
      isCurrent,
      signal: new AbortController().signal,
      summary: {
        status: 'ready',
        window: {
          fromInclusive: '2026-01-01T00:00:00.000Z',
          toExclusive: '2026-02-01T00:00:00.000Z',
          timeZone: 'UTC',
        },
        availability: [
          {
            planId: deterministic.id,
            comparablePairs: 8,
            selectedReferenceCount: 16,
            lowerCount: 4,
            upperCount: 4,
            coverage: 'comparable',
          },
          {
            planId: novel.id,
            comparablePairs: 10,
            selectedReferenceCount: 20,
            lowerCount: 5,
            upperCount: 5,
            coverage: 'comparable',
          },
        ],
      },
    });
  return {
    generate,
    recommend,
    retire: () => {
      current = false;
    },
  };
}
test('one shared graph call ranks a stronger attested proposal before the retained catalog choice', async () => {
  const fixture = example();
  expect(HEALTH_PATTERN_CATALOG).not.toContain(novel);
  expect(await fixture.recommend()).toEqual([novel, deterministic]);
  expect(fixture.generate).toHaveBeenCalledTimes(1);
  const actual = JSON.stringify(fixture.generate.mock.calls[0]?.[0]);
  expect(actual).toContain('earlier_vs_later_observed');
  expect(actual).not.toMatch(
    /comparablePairs|lowerCount|upperCount|recordId|latestEvent/,
  );
  expect(fixture.generate.mock.calls[0]?.[0]?.tools ?? []).toEqual([]);
});

test('an unbranded remote grant never dispatches, and a retired owner returns no plan', async () => {
  const fixture = example(true);
  expect(await fixture.recommend()).toEqual([deterministic]);
  fixture.retire();
  expect(await fixture.recommend()).toEqual([]);
  expect(fixture.generate).not.toHaveBeenCalled();
});

test('only the real existing persisted Settings grant admits the exact selected remote operation', async () => {
  const identity = {
    providerId: 'fixture',
    modelId: 'fixture-model',
    recipient: 'fixture-recipient',
    authorityGeneration: 'fixture-generation',
    credentialEpoch: 'fixture-epoch',
  };
  const readGrant = jest.fn(async (): Promise<SettingsConsentGrant | null> => ({
    version: 1,
    catalogVersion: 'model-settings-v1',
    identity,
    permissions: conversationSettingsPermissions,
  }));
  const port = createSettingsConsentAuthorization({
    catalogVersion: 'model-settings-v1',
    resolveOwner: async () => ({
      slot: 'conversation',
      domain: 'model',
      identity,
      isCurrent: () => true,
    }),
    readGrant,
  });
  markSettingsOnlyExecutionConsent(port);
  const fixture = example(true, port);
  expect(await fixture.recommend()).toEqual([novel, deterministic]);
  expect(fixture.generate).toHaveBeenCalledTimes(1);
  readGrant.mockResolvedValue(null);
  expect(await fixture.recommend()).toEqual([deterministic]);
  expect(fixture.generate).toHaveBeenCalledTimes(1);
});

test('puts a generated complete question in the same menu without changing answer identity', async () => {
  const f = example(false, undefined, ['outcome', 'comparison', 'similarity']);
  const options = (await f.recommend()).flatMap(prepareHealthPatternQuestion);
  expect(options.map(option => option.plan)).toEqual([novel, deterministic]);
  expect(options[0]?.question).toContain('비슷했나요?');
  expect(options[0]?.plan).toBe(novel);
  expect(f.generate).toHaveBeenCalledTimes(1);
});

test('rejects extra metric, period and clinical wording from the visible question', async () => {
  const f = example(false, undefined, ['body-mass', 'last month', '당뇨병']);
  const options = (await f.recommend()).flatMap(prepareHealthPatternQuestion);
  expect(
    options.every(
      option => !/body-mass|last month|당뇨병/u.test(option.question),
    ),
  ).toBe(true);
  expect(f.generate).toHaveBeenCalledTimes(1);
});

test.each([
  [1280, 8192],
  [8192, 1280],
])('keeps local only with caps %i/%i', async (selected, adapter) => {
  const f = example(false, undefined, undefined, { selected, adapter });
  expect(await f.recommend()).toEqual([deterministic]);
  expect(f.generate).not.toHaveBeenCalled();
});

test.each([undefined, true] as const)(
  'preserves the 8K and native admission path (%s)',
  async native => {
    const f = example(false, undefined, undefined, {
      selected: 8192,
      adapter: 16384,
      native,
    });
    expect(await f.recommend()).toEqual([novel, deterministic]);
    expect(f.generate).toHaveBeenCalledTimes(1);
    const [wire, options] = f.generate.mock.calls[0]!;
    // This synthetic adapter has no SDK/report-output identity. It inherits
    // the shared planning reserve, not a recommendation-specific cap.
    expect(wire.maxOutputTokens).toBe(1024);
    expect(wire.tools ?? []).toHaveLength(0);
    expect(options?.analysisContextWindow).toBe(native ? 8192 : undefined);
  },
);
