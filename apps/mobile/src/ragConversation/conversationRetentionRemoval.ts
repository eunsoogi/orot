import type { ConversationRequestHideOperation } from '../storage/conversationRequestAdmission';
import type { createConversationArtifactStorage } from '../storage/conversationArtifactStorage';
import type { ConversationRetentionSlot } from './conversationSessionTurns';

type Storage = ReturnType<typeof createConversationArtifactStorage>;

/** The selected slot owns the exact durable deletion, and its file cleanup
 * runs only after the transaction has committed on that archive. */
export function createConversationRetentionRemoval(
  input: {
    openStorage: () => Promise<Storage>;
    retryConfirmedPhotoCleanup?: () => Promise<void>;
    reconcileStoredPhotos?: () => Promise<void>;
  },
  slots: Map<number, ConversationRetentionSlot>,
) {
  return {
    async discardRemovedVisitArtifact(
      id: number,
      artifactId: string,
      appointmentId: string,
    ) {
      const slot = slots.get(id);
      if (!slot || slot.hidden) return false;
      const storage = await input.openStorage();
      return storage.discardRemovedVisitArtifact(
        slot.id,
        artifactId,
        appointmentId,
      );
    },
    async remove(
      id: number,
      owned?: {
        storage: Storage;
        operation: ConversationRequestHideOperation;
        generation: number;
      },
    ) {
      const slot = slots.get(id);
      if (!slot) return;
      slot.hidden = true;
      const storage = await input.openStorage();
      if (owned && owned.storage !== storage)
        throw new Error('Conversation storage owner changed.');
      const generation =
        owned?.generation ?? (await storage.currentGeneration());
      await storage.removeOwnedSession(
        slot.id,
        slot.version,
        generation,
        owned?.operation,
      );
      for (const turn of slot.turns) turn.discardRetry();
      if (slots.get(id) === slot) slots.delete(id);
      try {
        if (
          (await input.openStorage()) === storage &&
          (await storage.currentGeneration()) === generation
        )
          await Promise.allSettled([
            input.retryConfirmedPhotoCleanup?.(),
            input.reconcileStoredPhotos?.(),
          ]);
      } catch {
        // The committed claims remain available for the existing cleanup replay.
      }
    },
  };
}
