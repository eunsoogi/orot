import { notifyConversationVisibilityChanged } from './conversationVisibilityEvents';
import { notifyLocalSourceDeleted } from './localDataClearEvents';

/**
 * Notify both conversation visibility observers and local-source subscribers
 * (Memory, Overview, open quote views) after a committed deletion.
 */
export function notifyConversationDeletionCommitted(
  sessionId: string,
  removedIds: readonly string[],
) {
  const idSet = new Set(removedIds);
  notifyConversationVisibilityChanged(sessionId);
  notifyLocalSourceDeleted('local', idSet, { artifactIds: idSet });
}
