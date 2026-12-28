import type { ConversationExecutionAdapter } from '../conversationExecutionLease';
import { createConversationSessions } from '../conversationSessions';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';

export async function setup(
  initialSelection = { providerId: 'synthetic', modelId: 'a' },
  databasePath = ':memory:',
) {
  const f = await healthContextFixture(undefined, databasePath);
  const storage = createConversationArtifactStorage(f.database);
  let model = initialSelection.modelId;
  let counter = 0;
  const options = {
    continuousSession: async (signal: AbortSignal) => {
      const selection = {
        providerId: initialSelection.providerId,
        modelId: model,
      };
      return {
        model: selection,
        ...(await storage.continuousSession(
          selection,
          `session-${++counter}`,
          '2026-11-16T00:00:00.000Z',
          signal,
        )),
      };
    },
    retention: createConversationSessionRetention({
      openStorage: async () => storage,
      createId: () => `extra-${++counter}`,
      now: () => '2026-11-16T00:00:00.000Z',
    }),
    restoreSession: async () => [],
  };
  const store = createConversationSessions(options);
  return {
    ...f,
    storage,
    options,
    store,
    select: (value: string) => {
      model = value;
    },
  };
}

/** Keep each mounted, unlocked session's lease and end spy independent. */
export function activeSessionExecution(): ConversationExecutionAdapter {
  return {
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe: () => () => {},
  };
}
