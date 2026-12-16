import type { SqlDatabase } from '@orot/storage';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import type { ConversationArtifact } from '../../storage/conversationArtifactTypes';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';
type Native = NonNullable<ReturnType<typeof conversationExecutionNative>>;
type Event = Parameters<Parameters<Native['subscribe']>[0]>[0];

// Stage an identical legacy narrative alongside the selected original.
export async function preparePossibilityDetail(
  database: SqlDatabase,
  storage: ReturnType<typeof createConversationArtifactStorage>,
  saved: ConversationArtifact,
) {
  const now = () => '2026-10-05T00:00:01.000Z';
  const legacy = {
    ...saved,
    id: 'legacy-identical-narrative',
    createdAt: now(),
    possibilityOriginal: undefined,
  };
  await storage.startRequest({
    id: legacy.id,
    sessionId: legacy.sessionId,
    sessionVersion: 0,
    question: legacy.question,
    createdAt: legacy.createdAt,
  });
  await storage.append(legacy);

  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
  jest
    .mocked(isCurrentLocalAgentMemoryDatabase)
    .mockImplementation(candidate => candidate === database);
  const native = jest.mocked(conversationExecutionNative);
  const probe = jest.fn().mockResolvedValue(true);
  const listeners = new Set<(event: Event) => void>();
  native.mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: probe,
    subscribe(listener: (event: Event) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  } as unknown as Native);
  return { legacy, probe, listeners };
}
