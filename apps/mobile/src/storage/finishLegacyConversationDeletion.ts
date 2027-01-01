import type { SqlDatabase } from '@orot/storage';
import { cleanUpConversationMealPhotos } from './conversationMealPhotoCleanup';
import { finalizeLegacyHiddenConversations } from './finalizeLegacyHiddenConversations';
import { createConversationSessionVisibility } from './conversationSessionVisibility';
import { createConversationStoredPhotoLinks } from './conversationStoredPhotoLinks';
import { createConversationConfirmedPhotoCleanup } from '../ragConversation/conversationConfirmedPhotoCleanup';
import { createConversationStoredPhotos } from '../ragConversation/conversationStoredPhotos';
import { discardConfirmedConversationPhoto } from '../medicalDocuments/discardConfirmedConversationPhoto';
import { nativeReplyNotifications } from '../replyNotifications/nativeReplyNotifications';

const pendingInventory = new WeakSet<SqlDatabase>();

/** Use the admitted first-open owner throughout; the native file bridge also
 * verifies its claim. Interrupted file receipts remain in the durable queue. */
export async function finishLegacyConversationDeletion(
  database: SqlDatabase,
  verify: () => void,
) {
  const removed = await finalizeLegacyHiddenConversations(database, verify);
  if (removed.length) {
    pendingInventory.add(database);
    await cleanUpConversationMealPhotos(database);
  }
  verify();
  for (const id of removed) {
    try {
      await nativeReplyNotifications().removeSession(id);
    } catch {
      // Notification availability does not reverse a committed deletion.
    }
    verify();
  }
  const ensure = async () => verify();
  const storage = createConversationSessionVisibility(database, ensure);
  const cleanup = createConversationConfirmedPhotoCleanup(
    async () => {
      verify();
      return storage;
    },
    async source => {
      verify();
      return discardConfirmedConversationPhoto(source);
    },
  );
  if ((await storage.pendingHiddenSessionPhotoCleanup()).length)
    await cleanup();
  verify();
  if (!pendingInventory.has(database)) return;
  const photos = createConversationStoredPhotos(async () => {
    verify();
    return createConversationStoredPhotoLinks(database, ensure);
  });
  if (!(await photos.reconcileInventory()))
    throw new Error('Conversation photo cleanup is unconfirmed.');
  verify();
  pendingInventory.delete(database);
}
