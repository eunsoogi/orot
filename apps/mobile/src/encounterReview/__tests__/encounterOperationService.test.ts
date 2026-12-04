import type { ConversationExecutionAdapter } from '../../ragConversation/conversationExecutionLease';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { resolveSelectedAiProvider } from '../../aiFeatures/integration/provider';
import { syntheticEncounterModel } from '../../agent/encounter/syntheticFixture';
import { sqliteReviewFixture, sourceId } from '../__fixtures__/sqliteReview';
import { createEncounterReviewService } from '../service';

jest.mock('../../aiFeatures/integration/provider', () => ({
  resolveSelectedAiProvider: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

const fixture = sqliteReviewFixture();

test('production local review starts without an app-side protection probe', async () => {
  const synthetic = syntheticEncounterModel(sourceId, true);
  const { provider } = synthetic.model;
  jest.mocked(resolveSelectedAiProvider).mockResolvedValue({
    status: 'ready',
    selection: { providerId: provider.id, modelId: 'synthetic' },
    option: {
      provider,
      modelId: 'synthetic',
      displayName: 'Synthetic',
      availability: { status: 'available' },
      privacyBoundary: 'on-device',
    },
    provider,
    modelId: 'synthetic',
    recipient: 'synthetic-local-model',
    remoteProcessing: false,
    onDeviceSelectionWitness: {
      isCurrent: () => true,
      subscribe: () => () => {},
    },
  });
  const protectedDataAvailable = jest.fn(async () => false);
  const cleanup = jest.fn();
  const bridge: ConversationExecutionAdapter = {
    bridgeAvailable: true,
    currentPhase: () => 'active',
    begin: async () => true,
    end: () => {},
    isActive: async () => true,
    protectedDataAvailable,
    subscribe: () => cleanup,
  };
  jest.mocked(conversationExecutionNative).mockReturnValue(bridge);
  const service = createEncounterReviewService();
  const consent = { authorize: jest.fn(async () => 'authorized' as const) };
  const start = () =>
    service.start(sourceId, consent, new AbortController().signal);
  // A false native protection answer is not consulted; a real read decides.
  expect((await start()).status).toBe('pending');
  expect(synthetic.calls()).toBe(1);
  expect(protectedDataAvailable).not.toHaveBeenCalled();
  expect(consent.authorize).not.toHaveBeenCalled();
  expect(cleanup).not.toHaveBeenCalled();
  expect(await fixture.rows()).toHaveLength(0);
});
