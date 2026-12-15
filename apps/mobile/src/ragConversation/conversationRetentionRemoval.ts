import type { ConversationRequestHideOperation } from '../storage/conversationRequestAdmission';
import type { createConversationArtifactStorage } from '../storage/conversationArtifactStorage';
import { protectConversationPhotosForUndo } from '../storage/conversationPhotoUndoProtection';
import type { ConversationRetentionSlot } from './conversationSessionTurns';

type Storage = ReturnType<typeof createConversationArtifactStorage>;
type Handle = Readonly<{ id: string; version: number | null }> | null;
type Protection = {
  release: () => void;
  receipt?: {
    readonly handle: NonNullable<Handle>;
    readonly storage: Storage;
    readonly generation: number;
  };
};

/** Keep restore-only photo files through the durable hide and live Undo window. */
export function createConversationRetentionRemoval(
  input: {
    openStorage: () => Promise<Storage>;
    retryConfirmedPhotoCleanup?: () => Promise<void>;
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
    async hide(
      id: number,
      owned?: {
        storage: Storage;
        operation: ConversationRequestHideOperation;
        generation: number;
      },
    ) {
      const slot = slots.get(id);
      if (!slot) return null;
      slot.hidden = true;
      // Register the next version before SQLite can expose the hidden row.
      const version = slot.version + 1;
      const protection: Protection = {
        release: protectConversationPhotosForUndo(slot.id, version),
      };
      release(slot.id, protections.get(slot.id));
      protections.set(slot.id, protection);
      let hiddenVersion: number | null = null;
      try {
        const storage = await input.openStorage();
        if (owned && owned.storage !== storage)
          throw new Error('Conversation storage owner changed.');
        const generation =
          owned?.generation ?? (await storage.currentGeneration());
        hiddenVersion = await storage.hideSession(
          slot.id,
          slot.version,
          generation,
          owned?.operation,
        );
        for (const turn of slot.turns) turn.discardRetry();
        const handle = { id: slot.id, version: hiddenVersion };
        if (
          hiddenVersion === version &&
          protections.get(slot.id) === protection
        )
          protection.receipt = { handle, storage, generation };
        return handle;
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
      const receipt = protection?.receipt;
      // A replacement archive may reuse the same ID and revision. Only the
      // original hide receipt can restore this entry, including its generation.
      if (
        !receipt ||
        receipt.handle !== handle ||
        (await input.openStorage()) !== receipt.storage ||
        protections.get(slot.id) !== protection
      )
        throw new Error('Conversation is unavailable.');
      slot.version = await receipt.storage.undoHiddenSession(
        slot.id,
        handle.version,
        receipt.generation,
      );
      slot.hidden = false;
      release(slot.id, protection);
    },
    async finalize(handle: Handle): Promise<boolean> {
      if (!handle) return true;
      if (handle.version == null) return false;
      const protection = protections.get(handle.id);
      const receipt = protection?.receipt;
      if (!receipt || receipt.handle !== handle) return false;
      const current = () => protections.get(handle.id) === protection;
      // Keep the Undo capability if SQLite has not committed finalization.
      // A replacement archive never inherits the old storage owner's receipt.
      if ((await input.openStorage()) !== receipt.storage || !current())
        return false;
      const sources = await receipt.storage.finalizeHiddenSession(
        handle.id,
        handle.version,
        receipt.generation,
      );
      if (sources === null) return false;
      try {
        if (
          current() &&
          (await input.openStorage()) === receipt.storage &&
          (await receipt.storage.currentGeneration()) === receipt.generation &&
          current()
        ) {
          await Promise.allSettled([
            sources.length ? input.retryConfirmedPhotoCleanup?.() : undefined,
            input.reconcileStoredPhotos?.(),
          ]);
        }
      } catch {
        // The durable claim can be retried when the current archive reopens.
      } finally {
        release(handle.id, protection);
      }
      return true;
    },
  };
}
