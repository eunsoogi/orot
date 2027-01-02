import '../../../../test-support/mocks/localAndMemoryStorage';
import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import { seedSyntheticEncounter } from '../../../agent/encounter/syntheticFixture';
import { createEncounterReviewService } from '../../../encounterReview/service';
import { openLocalStorage } from '../../../storage/secureDatabase';
import { createRecordingTitleGeneration } from '../../../recording/recordingTitleGeneration';
import { appleFoundationModelsProvider } from '../../../providers/apple';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../../../providers/selection/options';
import { providerSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import { createSelectedHealthPatternService } from '../selectedHealthPatternService';
import { syntheticHealthPatternTools } from '../testSupport/healthPatternToolsFixture';
import { healthPatternPlanFor } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { createFeatureSelectors } from '../selectReportSession';
import { continuousSessionOption } from '../continuousSessionOption';
import { prepareConversationContinuation } from '../prepareConversationContinuation';
import { resolveSelectedAiProvider, requireSelectedAi } from '../provider';
import type { RagConversationObserver } from '../../../ragConversation/conversationObserver';

jest.mock('../../../agent/polyfills', () => ({}));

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
    .mockRejectedValue(Error('Unexpected request'));
  stream = jest
    .spyOn(provider, 'stream')
    .mockImplementation(async function* () {
      throw Error('Unexpected stream');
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

test('recording candidate preparation loads its exact synthetic transcript then rejects the unsized model', async () => {
  const connection = openSqliteTestDatabase(':memory:');
  try {
    await prepareBorrowedDatabase(connection.database);
    const repo = createRecordRepository(connection.database);
    const source = 'synthetic-review-recording';
    await seedSyntheticEncounter(repo, source);
    jest.mocked(openLocalStorage).mockResolvedValue(repo);
    await expect(
      createEncounterReviewService().start(
        source,
        consent,
        new AbortController().signal,
      ),
    ).resolves.toMatchObject({ status: 'model-unavailable' });
    expect(availability).toHaveBeenCalled();
  } finally {
    connection.close();
  }
});

test('explicit recording title generation refuses before opening the protected record owner', async () => {
  const storage = jest.fn(async () => {
    throw Error('Unexpected protected data access');
  });
  const start = createRecordingTitleGeneration({ storage });
  await expect(
    start('synthetic-recording', new AbortController().signal, () => true),
  ).resolves.toBeUndefined();
  expect(availability).toHaveBeenCalled();
  expect(storage).not.toHaveBeenCalled();
});

test.each(['conversation', 'report'] as const)(
  'fresh retained %s session refuses without capacity and does not offer a saved retry',
  async kind => {
    const selectors = createFeatureSelectors(undefined);
    const storage = jest.fn(async () => {
      throw Error('Unexpected storage access');
    });
    const options = continuousSessionOption(
      () => selectors.selectedAi('conversation-text'),
      storage,
      undefined,
      signal => selectors.selectedAi({ kind: 'report', signal }),
    );
    const signal = new AbortController().signal;
    const open =
      kind === 'report'
        ? options.continuousReportSession
        : options.continuousSession;
    await expect(open!(signal)).rejects.toMatchObject({
      status: 'unavailable',
    });
    await expect(
      options.prepareSavedHistoryRetry!(
        { id: 'synthetic', version: 1 },
        signal,
      ),
    ).resolves.toBeUndefined();
    expect(availability).toHaveBeenCalled();
    expect(storage).not.toHaveBeenCalled();
  },
);

test('a previously admitted continuation revalidates the actual model and rejects when the window becomes unavailable', async () => {
  availability.mockResolvedValueOnce({
    status: 'available',
    contextWindowTokens: 8192,
    nativeContextAdmission: true,
  });
  const select = async () =>
    requireSelectedAi(await resolveSelectedAiProvider());
  const previous = await select();
  const observe = {
    openWorkflowContinuation: async () => ({}) as never,
    retentionRequestId: 'synthetic-request',
    retentionSession: { id: 'synthetic-session', version: 1 },
    onWorkflowPauseController: () => {},
    onWorkflowPaused: async () => true,
  } as RagConversationObserver;
  const continuation = await prepareConversationContinuation(
    observe,
    previous,
    select,
  );
  expect(continuation).toBeDefined();
  await expect(
    continuation!.validateSelection!(new AbortController().signal),
  ).rejects.toMatchObject({ status: 'unavailable' });
  expect(availability).toHaveBeenCalledTimes(2);
});

test('selected health-pattern analysis refuses before requesting evidence for an explicitly prepared comparison', async () => {
  const { selectedAiForReport } = createFeatureSelectors(undefined);
  const plan = healthPatternPlanFor(
    'steps',
    'body-mass',
    'same_civil_day',
    'lower_vs_upper_observed',
  )!;
  const question = { plan, question: 'Synthetic pattern question' };
  const readSelectedSeries = jest.fn(async () => {
    throw Error('Unexpected protected data access');
  });
  const tools = jest.fn(syntheticHealthPatternTools());
  const service = createSelectedHealthPatternService({
    selectedAi: selectedAiForReport,
    consent,
    tools,
    requireOnDeviceSelectionWitness: true,
  });
  const isCurrent = () => true;
  expect(
    service.prepare({
      question,
      window: {
        fromInclusive: '2035-01-01T00:00:00.000Z',
        toExclusive: '2035-01-29T00:00:00.000Z',
        timeZone: 'UTC',
      },
      isCurrent,
      readSelectedSeries,
    }),
  ).toBe(true);
  expect(availability).not.toHaveBeenCalled();
  await expect(
    service.launch(question, {
      signal: new AbortController().signal,
      isCurrent,
    }),
  ).resolves.toMatchObject({ status: 'model-unavailable' });
  expect(availability).toHaveBeenCalled();
  expect(readSelectedSeries).not.toHaveBeenCalled();
  expect(tools).not.toHaveBeenCalled();
});
