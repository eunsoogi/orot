import type { createConversationArtifactStorage } from '../storage/conversationArtifactStorage';
import type { ConversationCompletionIdentity } from '../storage/conversationCompletionReader';
import type { ConversationRetentionSlot } from './conversationSessionTurns';

type Storage = ReturnType<typeof createConversationArtifactStorage>;

/** Reads of a stored conversation that is not the shown one. */
export type EarlierRead =
  'readEarlierVoiceQuote' | 'isEarlierConversation' | 'hasStoredTaskCard';

/** Resolve only a restored local marker explicitly selected by the app-owned UI.
 * This is a local quote, not provider dispatch permission or a finalized turn. */
export function createConversationRetentionReadActions(
  openStorage: () => Promise<Storage>,
  slots: ReadonlyMap<number, ConversationRetentionSlot>,
) {
  return {
    async readCommittedCompletion(identity: ConversationCompletionIdentity) {
      return (await openStorage()).readCommittedCompletion(identity);
    },
    /** A stored conversation that can only be read, because new turns belong to
     * another one. */
    async isEarlierConversation(sessionId: string) {
      return (await openStorage()).isEarlierConversation(sessionId);
    },
    async hasStoredTaskCard(
      conversation: { readonly id: string; readonly version: number },
      cardId: string,
    ) {
      const { id, version } = conversation;
      const cards = await (
        await openStorage()
      ).readTaskCards(id, version, [cardId]);
      return cards.length > 0;
    },
    /** The captions of one call stored in an earlier conversation. */
    async readEarlierVoiceQuote(input: {
      readonly conversation: { readonly id: string; readonly version: number };
      readonly marker: string;
      readonly signal: AbortSignal;
    }) {
      const { conversation, marker, signal } = input;
      return (await openStorage()).readExplicitObservedVoiceQuote(
        conversation.id,
        conversation.version,
        marker,
        signal,
        () => !signal.aborted,
      );
    },
    async readExplicitPriorVoiceContext(input: {
      readonly session: number;
      readonly marker: string;
      readonly isExplicitSelectionCurrent: () => boolean;
      readonly signal: AbortSignal;
    }) {
      const slot = slots.get(input.session);
      if (!slot?.ready || slot.hidden) return;
      const version = slot.version;
      const current = () =>
        !input.signal.aborted &&
        input.isExplicitSelectionCurrent() &&
        slots.get(input.session) === slot &&
        !slot.hidden &&
        slot.version === version;
      if (!current()) return;
      const storage = await openStorage();
      if (!current()) return;
      const answer = await storage.readExplicitObservedVoiceQuote(
        slot.id,
        version,
        input.marker,
        input.signal,
        current,
      );
      return current() ? answer : undefined;
    },
  };
}

/** Retention actions that a conversation session can run without. */
export type OptionalRetention =
  | 'reserveWarmTurn'
  | 'beginSession'
  | 'saveTaskCard'
  | 'discardUnpublished'
  | 'readExplicitPriorVoiceContext'
  | EarlierRead
  | 'readCommittedCompletion'
  | 'adoptTurn'
  | 'releaseAdoptedTurn'
  | 'prepareInitialPossibilityHide'
  | 'readmitExactPossibilityRollback'
  | 'attachListed';
