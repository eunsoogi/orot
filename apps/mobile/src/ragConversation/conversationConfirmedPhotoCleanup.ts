import type { createConversationArtifactStorage } from '../storage/conversationArtifactStorage';

type Storage = Pick<
  ReturnType<typeof createConversationArtifactStorage>,
  'pendingHiddenSessionPhotoCleanup' | 'completeHiddenSessionPhotoCleanup'
>;

/** Replay only finalized claims. An absent file is a valid native success after an interrupted receipt. */
export function createConversationConfirmedPhotoCleanup(
  open: () => Promise<Storage>,
  discard: (sourceId: string) => Promise<boolean>,
) {
  let tail = Promise.resolve();
  return () => {
    const attempt = tail.then(async () => {
      const storage = await open();
      for (const sourceId of await storage.pendingHiddenSessionPhotoCleanup()) {
        try {
          // Native checks the claim again on the live protected database while deleting.
          if (await discard(sourceId))
            await storage.completeHiddenSessionPhotoCleanup(sourceId);
        } catch {
          // One failed file or receipt must not prevent later claims from being tried.
        }
      }
    });
    // A finalization can commit after an earlier pass has read its inventory.
    tail = attempt.catch(() => {});
    return attempt;
  };
}
