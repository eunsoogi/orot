import { installConversationExecution } from '../../../test-support/installConversationExecution';
import { continuousSessionOption } from '../../aiFeatures/integration/continuousSessionOption';
import { apple } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { createConversationArtifactStorage } from '../conversationArtifactStorage';

type Storage = ReturnType<typeof createConversationArtifactStorage>;
const selection = (providerId: string) => ({
  providerId,
  modelId: apple.modelId,
});

export async function prepareOwnedDailyBookmarkFixtureSession(
  storage: Storage,
  providerId?: string,
) {
  if (providerId) {
    await storage.continuousSession(
      selection(providerId),
      'follow-up-session',
      '2035-01-01T12:00:00.000Z',
      new AbortController().signal,
    );
  } else {
    await storage.createSession(
      'follow-up-session',
      await storage.currentGeneration(),
    );
  }
}

/** Keep exact persisted owner matching and the real binder; stub only native
 * selection observation and provider resolution (never inference). */
export function dailyBookmarkSelectionFixture(
  storage: Storage,
  providerId: string,
  protectedDataAvailable?: () => Promise<boolean>,
) {
  const model = selection(providerId);
  const generate = jest.fn();
  const restoreExecution = installConversationExecution(protectedDataAvailable);
  return {
    generate,
    options: {
      ...continuousSessionOption(
        async () => ({
          status: 'ready',
          selection: model,
          option: apple,
          provider: { ...apple.provider, id: providerId, generate },
          modelId: model.modelId,
          recipient: 'Synthetic model',
          remoteProcessing: providerId !== apple.provider.id,
        }),
        async () => storage,
        () => () => () => true,
      ),
      execution: conversationExecutionNative() ?? undefined,
    },
    restore() {
      restoreExecution();
    },
  };
}
