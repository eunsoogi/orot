import type { AiFeatureLocalData } from './localData';
import type { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';

/** Recover interrupted work once before this app owner can dispatch a new request. */
export function createConversationSessionStorage(
  loadLocalData: () => Promise<AiFeatureLocalData>,
  retirePhoto?: (sourceId: string) => Promise<void>,
) {
  let recovered: Promise<void> | undefined;
  let cleaning: Promise<void> | undefined;
  return async () => {
    const data = await loadLocalData();
    if (!data.openConversationArtifactStorage)
      throw new Error('Conversation storage is unavailable.');
    const storage = await data.openConversationArtifactStorage();
    await (recovered ??= (async () => {
      await storage.finalizeHiddenSessions();
      await storage.recoverInterruptedToolEvents();
      await storage.interruptRecoveredRequests();
    })().catch(error => {
      recovered = undefined;
      throw error;
    }));
    // Cleanup cannot block text History. Failed or unavailable native removals retain their receipt.
    if (retirePhoto && !cleaning) {
      cleaning = retirePendingHistoryPhotoCopies(storage, retirePhoto)
        .catch(() => {})
        .finally(() => {
          cleaning = undefined;
        });
    }
    return storage;
  };
}

/** An unsuccessful native delete leaves the exact opaque ID available for later retry. */
export async function retirePendingHistoryPhotoCopies(
  storage: Pick<
    ReturnType<typeof createConversationArtifactStorage>,
    'pendingHiddenSessionPhotoCleanup' | 'acknowledgeHiddenSessionPhotoCleanup'
  >,
  retire: (sourceId: string) => Promise<void>,
) {
  for (const id of await storage.pendingHiddenSessionPhotoCleanup()) {
    try {
      await retire(id);
      await storage.acknowledgeHiddenSessionPhotoCleanup(id);
    } catch {
      // A future protected open retries the same opaque source.
    }
  }
}
