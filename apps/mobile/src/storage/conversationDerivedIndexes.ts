import type { SqlExecutor } from '@orot/storage';
import { setupRecentCatalogMutationReceipt } from './recentCatalogMutationReceipt';
import { installRecentConversationIndex } from './recentConversationCatalogIndex';
import { setupMemoryParentQuarantine } from './agentMemoryParentQuarantine';
import { setupConversationSessionList } from './conversationSessionList';

/** Indexes derived from the conversation tables, installed after all of them. */
export async function setupConversationDerivedIndexes(tx: SqlExecutor) {
  await installRecentConversationIndex(tx);
  // The receipt below only watches tables that already exist.
  await setupMemoryParentQuarantine(tx);
  await setupRecentCatalogMutationReceipt(tx);
  // History's activity records observe every conversation table, so install them last.
  await setupConversationSessionList(tx, { settleOnInstall: true });
}
