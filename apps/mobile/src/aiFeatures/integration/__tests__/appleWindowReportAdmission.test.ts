import { appleFoundationModelsProvider } from '../../../providers/apple';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../../../providers/selection/options';
import { providerSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import { resolveSelectedAiProvider } from '../provider';
import { createFeatureSelectors } from '../selectReportSession';
import { createRagConversationService } from '../ragConversationService';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { selectDailyReportProvider } from '../dailyReportProviderSelection';
import type { DailyReportRunInput } from '../dailyReportTypes';
import { createPatternRecommendations } from '../healthPatternRecommendations';
import { syntheticHealthPatternTools } from '../testSupport/healthPatternToolsFixture';
import {
  HEALTH_PATTERN_CATALOG,
  healthPatternPlanFor,
} from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { createRecapCompletion } from '../../../transcription/recapCompletion';
import { recapInput } from '../../../../../../packages/agent-runtime/__tests__/recap-fixtures';
import { generateConversationVisitQuestions } from '../conversationVisitQuestions';
import { appointment } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { publicMedicalQueryConsent } from '../../../agent/execution/publicMedicalQueryConsent';
import { conversationIntentRequests } from '../conversationIntent';

jest.mock(
  '../../../storage/deviceKeychain',
  () =>
    require('../../../../test-support/keychainMock').syntheticKeychain().module,
);

const provider = appleFoundationModelsProvider;
const selection = {
  providerId: provider.id,
  modelId: APPLE_FOUNDATION_MODEL_SELECTION_ID,
};
const denied = () => {
  throw new Error('No model or protected data work is admitted.');
};
const consent = { authorize: jest.fn(async () => 'authorized' as const) };
let availability: jest.SpyInstance;
let generate: jest.SpyInstance;
let stream: jest.SpyInstance;

beforeEach(async () => {
  availability = jest
    .spyOn(provider, 'getAvailability')
    .mockResolvedValue({ status: 'available' });
  generate = jest
    .spyOn(provider, 'generate')
    .mockImplementation(async () => denied());
  stream = jest
    .spyOn(provider, 'stream')
    .mockImplementation(async function* () {
      denied();
    });
  await providerSelectionStore.save(selection);
  consent.authorize.mockClear();
});
afterEach(() => {
  try {
    expect(generate).not.toHaveBeenCalled();
    expect(stream).not.toHaveBeenCalled();
    expect(consent.authorize).not.toHaveBeenCalled();
  } finally {
    jest.restoreAllMocks();
  }
});

test.each(['ordinary', 'typed possibility'] as const)(
  'actual %s Conversation entry refuses a model lacking capacity',
  async mode => {
    const { selectedAi } = createFeatureSelectors(undefined);
    const loadLocalData = jest.fn(async () => denied());
    const ragRunner = jest.fn(async () => denied());
    const send = createRagConversationService({
      consent,
      queryConsent: publicMedicalQueryConsent(consent),
      externalEvidence: {} as never,
      loadLocalData,
      selectedAi: () => selectedAi('conversation-text'),
      selectedAiForReport: (signal, pending) =>
        selectedAi(
          { kind: 'report', signal, basePurpose: 'conversation-text' },
          pending,
        ),
      registry: new LocalEvidenceReferenceRegistry(),
      ragRunner,
    });
    const typed = mode === 'typed possibility';
    const outcome = await send(
      typed ? conversationIntentRequests.possibilities : '합성 질문입니다.',
      [],
      new AbortController().signal,
      { inputOrigin: 'composer' },
      typed
        ? {
            intent: 'possibilities',
            entryKey: 'typed-fixture',
            typedPossibilityReport: true,
          }
        : undefined,
    );
    expect(outcome).toEqual({
      status: 'failure',
      kind: 'provider_unavailable',
    });
    expect(availability).toHaveBeenCalled();
    expect(loadLocalData).not.toHaveBeenCalled();
    expect(ragRunner).not.toHaveBeenCalled();
  },
);

test('Daily Summary selection itself refuses the selected model before its data or consent stages', async () => {
  const input = {
    consent,
    deadlineContext: { stage: 'workflow', timedOut: false },
    // These ports are deliberately unusable at the provider-only stage.
    get data() {
      return denied();
    },
    get storage() {
      return denied();
    },
    now: () => denied(),
    createRunId: () => denied(),
  } satisfies DailyReportRunInput;
  await expect(
    selectDailyReportProvider(input, {
      timeZone: 'UTC',
      scope: {},
      mode: { kind: 'reuse_or_generate' },
      signal: new AbortController().signal,
    }),
  ).resolves.toEqual({ status: 'unavailable', code: 'provider_unavailable' });
  expect(input.deadlineContext.stage).toBe('workflow');
  expect(availability).toHaveBeenCalled();
});

test('health-pattern recommendation preserves the eligible deterministic questions without model dispatch', async () => {
  const deterministic = HEALTH_PATTERN_CATALOG[0]!;
  const novel = healthPatternPlanFor(
    'first-recorded-meal-clock',
    'steps',
    'same_civil_day',
    'earlier_vs_later_observed',
  )!;
  const prepared = {
    readCommittedHealthPatternSummary: async () => ({
      status: 'unavailable' as const,
    }),
    confirmPreparedHealthPatternSummary: jest.fn(async () => true),
  };
  const tools = jest.fn(syntheticHealthPatternTools());
  const { selectedAiForReport } = createFeatureSelectors(undefined);
  const service = createPatternRecommendations(
    consent,
    selectedAiForReport,
    tools,
    undefined,
    prepared,
  );
  const result = await service.recommendHealthPatterns({
    isCurrent: () => true,
    signal: new AbortController().signal,
    summary: {
      status: 'ready',
      window: {
        fromInclusive: '2026-01-01T00:00:00.000Z',
        toExclusive: '2026-02-01T00:00:00.000Z',
        timeZone: 'UTC',
      },
      availability: [deterministic, novel].map(({ id }) => ({
        planId: id,
        comparablePairs: 8,
        selectedReferenceCount: 16,
        lowerCount: 4,
        upperCount: 4,
        coverage: 'comparable' as const,
      })),
    },
  });
  expect(prepared.confirmPreparedHealthPatternSummary).toHaveBeenCalled();
  expect(availability).toHaveBeenCalled();
  expect(tools).not.toHaveBeenCalled();
  expect(result.length).toBeGreaterThan(0);
});

test('recording recap uses its own validated transcript/visit owner and refuses before opening review data', async () => {
  const input = recapInput();
  const loadInput = jest.fn(async () => input);
  const loadCurrent = jest.fn(async () => input);
  const localData = jest.fn(async () => denied());
  const onOutcome = jest.fn(async () => undefined);
  const signal = new AbortController().signal;
  const completion = createRecapCompletion({
    loadInput,
    loadCurrent,
    localData,
    onOutcome,
    consent,
  });
  const outcome = { status: 'unavailable', errorCode: 'provider_unavailable' };
  await expect(
    completion(input.recordingSourceId, input.segments, signal),
  ).resolves.toEqual(outcome);
  expect(loadInput).toHaveBeenCalledTimes(1);
  expect(onOutcome).toHaveBeenCalledWith(outcome, signal);
  expect(availability).toHaveBeenCalled();
  expect(loadCurrent).not.toHaveBeenCalled();
  expect(localData).not.toHaveBeenCalled();
});

test('Visit questions rejects the selected model before consent or generation', async () => {
  const operations = {
    loadAppointment: jest.fn(async () => appointment),
    generate: jest.fn(),
    save: jest.fn(),
  };
  const confirmConsent = jest.fn(async () => false);
  const loadSaved = jest.fn(async (appointmentId: string) => ({
    status: 'ready' as const,
    appointmentId,
    questions: [],
    caveats: [],
    restorationNotice: '',
  }));
  const signal = new AbortController().signal;
  await expect(
    generateConversationVisitQuestions({
      ownerKey: 'fixture-visit',
      appointmentId: appointment.id,
      request: '합성 진료 질문 요청',
      operations,
      loadSaved,
      resolveSelectedAi: () =>
        resolveSelectedAiProvider(undefined, undefined, {
          kind: 'report',
          signal,
        }),
      confirmConsent,
      isCurrentOwner: () => true,
      signal,
    }),
  ).resolves.toMatchObject({ status: 'provider_unavailable' });
  expect(operations.loadAppointment).toHaveBeenCalledTimes(1);
  expect(availability).toHaveBeenCalled();
  expect(confirmConsent).not.toHaveBeenCalled();
  expect(operations.generate).not.toHaveBeenCalled();
});
