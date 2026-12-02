import type { createConversationArtifactStorage } from '../storage/conversationArtifactStorage';
import { protectConversationPhotosForUndo } from '../storage/conversationPhotoUndoProtection';
import type { ConversationRetentionSlot } from './conversationSessionTurns';

type Protection = { version: number; release: () => void };
type Handle = { id: string; version: number | null } | null;

/** Keep restore-only photo files through the durable hide and live Undo window. */
export function createConversationRetentionRemoval(
  input: {
    openStorage: () => Promise<
      ReturnType<typeof createConversationArtifactStorage>
    >;
    retirePhoto?: (sourceId: string) => Promise<void>;
    reconcileStoredPhotos?: () => Promise<void>;
  },
  slots: Map<number, ConversationRetentionSlot>,
) {
  const protections = new Map<string, Protection>();
  function release(id: string, protection: Protection | undefined) {
    if (!protection || protections.get(id) !== protection) return;
    protection.release();
    protections.delete(id);
  }
  return {
    releaseProtections() {
      for (const [id, protection] of protections) release(id, protection);
    },
    async hide(id: number) {
      const slot = slots.get(id);
      if (!slot) return null;
      slot.hidden = true;
      // Register the next version before SQLite can expose the hidden row.
      const version = slot.version + 1;
      const protection = {
        version,
        release: protectConversationPhotosForUndo(slot.id, version),
      };
      release(slot.id, protections.get(slot.id));
      protections.set(slot.id, protection);
      let hiddenVersion: number | null = null;
      try {
        const storage = await input.openStorage();
        hiddenVersion = await storage.hideSession(slot.id, slot.version);
        for (const turn of slot.turns) turn.discardRetry();
        return { id: slot.id, version: hiddenVersion };
      } finally {
        if (hiddenVersion !== version) release(slot.id, protection);
      }
    },
    async undo(id: number, handle: Handle) {
      if (!handle) return;
      const slot = slots.get(id);
      if (!slot || !slot.hidden || slot.id !== handle.id)
        throw new Error('Conversation is unavailable.');
      if (handle.version === null) {
        slots.delete(id);
        return;
      }
      const protection = protections.get(slot.id);
      const storage = await input.openStorage();
      slot.version = await storage.undoHiddenSession(slot.id, handle.version);
      slot.hidden = false;
      if (protection?.version === handle.version) release(slot.id, protection);
    },
    async finalize(handle: Handle) {
      if (handle?.version == null) return;
      const protection = protections.get(handle.id);
      const storage = await input.openStorage();
      const sources = await storage.finalizeHiddenSession(
        handle.id,
        handle.version,
      );
      if (protection?.version === handle.version)
        release(handle.id, protection);
      await Promise.allSettled([
        ...sources.map(async source => {
          if (!input.retirePhoto) return;
          await input.retirePhoto(source);
          await storage.acknowledgeHiddenSessionPhotoCleanup(source);
        }),
        input.reconcileStoredPhotos?.(),
      ]);
    },
  };
}
