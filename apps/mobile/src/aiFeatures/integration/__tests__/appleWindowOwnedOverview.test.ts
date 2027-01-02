import { appleFoundationModelsProvider } from '../../../providers/apple';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../../../providers/selection/options';
import { providerSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import { conversationIntentRequests } from '../conversationIntent';
import { ownOverviewPossibilityShortcut } from '../overviewConsultedPossibilityOwner';
import { resolveRagModel } from '../conversationVoiceSelection';
import { createFeatureSelectors } from '../selectReportSession';
import { createRagConversationService } from '../ragConversationService';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { publicMedicalQueryConsent } from '../../../agent/execution/publicMedicalQueryConsent';
import type { RagConversationServiceDependencies } from '../ragConversationServiceDependencies';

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

beforeEach(async () => {
  jest.useFakeTimers();
  await providerSelectionStore.save(selection);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('the current Overview tap admits the pending local window, then waits for its own measured capacity', async () => {
  const available = jest
    .spyOn(provider, 'getAvailability')
    .mockResolvedValueOnce({
      status: 'available',
      contextWindowTokens: 0,
      nativeContextAdmission: true,
    })
    .mockResolvedValue({
      status: 'available',
      contextWindowTokens: 8192,
      nativeContextAdmission: true,
    });
  const generate = jest
    .spyOn(provider, 'generate')
    .mockRejectedValue(new Error('Unexpected synthetic model request.'));
  const stream = jest
    .spyOn(provider, 'stream')
    .mockImplementation(async function* () {
      throw new Error('Unexpected synthetic model stream.');
    });
  const selectors = createFeatureSelectors(undefined);
  const observed: number[] = [];
  const selectedAiForReport = jest.fn(
    async (signal: AbortSignal, allowPendingContext?: boolean) => {
      const selected = await selectors.selectedAi(
        { kind: 'report', signal, basePurpose: 'conversation-text' },
        allowPendingContext,
      );
      observed.push(
        selected.option.nativeContextProbePending
          ? 0
          : (selected.option.contextWindowTokens ?? -1),
      );
      return selected;
    },
  );
  const forbidden = jest.fn(async () => {
    throw Error('Unexpected work before measured model admission');
  });
  const consent = { authorize: forbidden };
  const dependencies: RagConversationServiceDependencies = {
    consent,
    queryConsent: publicMedicalQueryConsent(consent),
    externalEvidence: { search: forbidden },
    loadLocalData: forbidden,
    selectedAi: () => selectors.selectedAi('conversation-text'),
    selectedAiForReport,
    registry: new LocalEvidenceReferenceRegistry(),
    ragRunner: forbidden,
  };
  const controller = new AbortController();
  const signal = controller.signal;
  const lease = { id: 'synthetic-session', version: 1 };
  const send = ownOverviewPossibilityShortcut(
    async (_, __, linked, observer, entry) => {
      const result = await resolveRagModel(dependencies, linked ?? signal, {
        entry,
        observer,
        parentSignal: signal,
        hasPhoto: false,
      });
      return {
        status: 'answer',
        answer: String(result.selected?.option.contextWindowTokens),
        citations: [],
      };
    },
    1,
    lease,
    () => !signal.aborted,
  );
  const result = send(
    conversationIntentRequests.possibilities,
    [],
    signal,
    {
      inputOrigin: 'shortcut',
      retentionRequestId: 'synthetic-request',
      retentionSession: lease,
    },
    {
      intent: 'possibilities',
      entryKey: 'conversation-choice:1',
      directOverviewPossibilityRequest: true,
    },
  );
  // Wait through both possible admission timings, then check what the actual
  // feature resolver returned, not an injected ready selection or just a flag.
  await jest.advanceTimersByTimeAsync(1000);
  expect(await result).toMatchObject({ answer: '8192' });
  expect(observed).toEqual([0, 8192]);
  expect(available).toHaveBeenCalledTimes(2);
  expect(forbidden).not.toHaveBeenCalled();
  expect(generate).not.toHaveBeenCalled();
  expect(stream).not.toHaveBeenCalled();
});

test('the actual owned Overview request refuses an available model with no size before protected data or dispatch', async () => {
  const available = jest
    .spyOn(provider, 'getAvailability')
    .mockResolvedValue({ status: 'available' });
  const generate = jest
    .spyOn(provider, 'generate')
    .mockRejectedValue(Error('Unexpected request'));
  const stream = jest
    .spyOn(provider, 'stream')
    .mockImplementation(async function* () {
      throw Error('Unexpected stream');
    });
  const consent = { authorize: jest.fn(async () => 'authorized' as const) };
  const loadLocalData = jest.fn(async () => {
    throw Error('Unexpected protected data admission');
  });
  const ragRunner = jest.fn(async () => {
    throw Error('Unexpected model workflow');
  });
  const selectors = createFeatureSelectors(undefined);
  const route = createRagConversationService({
    consent,
    queryConsent: publicMedicalQueryConsent(consent),
    externalEvidence: {} as never,
    loadLocalData,
    selectedAi: () => selectors.selectedAi('conversation-text'),
    selectedAiForReport: (signal, pending) =>
      selectors.selectedAi(
        { kind: 'report', signal, basePurpose: 'conversation-text' },
        pending,
      ),
    registry: new LocalEvidenceReferenceRegistry(),
    ragRunner,
  });
  const signal = new AbortController().signal;
  const lease = { id: 'synthetic-session', version: 1 };
  const send = ownOverviewPossibilityShortcut(
    route,
    1,
    lease,
    () => !signal.aborted,
  );
  const result = send(
    conversationIntentRequests.possibilities,
    [],
    signal,
    {
      inputOrigin: 'shortcut',
      retentionRequestId: 'synthetic-request',
      retentionSession: lease,
    },
    {
      intent: 'possibilities',
      entryKey: 'conversation-choice:1',
      directOverviewPossibilityRequest: true,
    },
  );
  await jest.advanceTimersByTimeAsync(1000);
  expect(await result).toEqual({
    status: 'failure',
    kind: 'provider_unavailable',
  });
  expect(available).toHaveBeenCalledTimes(1);
  expect(loadLocalData).not.toHaveBeenCalled();
  expect(consent.authorize).not.toHaveBeenCalled();
  expect(ragRunner).not.toHaveBeenCalled();
  expect(generate).not.toHaveBeenCalled();
  expect(stream).not.toHaveBeenCalled();
});
