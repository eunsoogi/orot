import type { SqlExecutor } from '@orot/storage';
import { setupRecentCatalogMutationReceipt } from './recentCatalogMutationReceipt';
import { installRecentConversationIndex } from './recentConversationCatalogIndex';
import {
  setupConversationSessionList,
  settlePendingSessions,
} from './conversationSessionList';

/** Indexes derived from the conversation tables, installed after all of them. */
export async function setupConversationDerivedIndexes(tx: SqlExecutor) {
  await installRecentConversationIndex(tx);
  await setupRecentCatalogMutationReceipt(tx);
  // History's activity records observe every conversation table, so install them last.
  await setupConversationSessionList(tx);
  // Keep maintenance off the History read path. Pending rows remain queryable.
  await settlePendingSessions(tx);
}
