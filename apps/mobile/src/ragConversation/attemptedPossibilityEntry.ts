import type { ConversationEntryContext } from '../aiFeatures/integration/conversationIntent';
import type { ConversationSessions } from './conversationSessions';
import {
  conversationEntryForSession,
  setConversationEntryForSession,
} from './useConversationEntryIntent';

// Choices whose own quick request already ran and did not complete.
const attemptedQuickEntries = new WeakSet<ConversationEntryContext>();

/** A quick-request Disease Possibility choice that failed or was cancelled
 * keeps its entry; the widget retry selects a new entry of its own. */
export function markQuickEntryAttempted(context: ConversationEntryContext) {
  if (context.intent === 'possibilities') attemptedQuickEntries.add(context);
}

/** A typed turn after such an attempt is a new request: it returns the
 * session to ordinary conversation and asks the shared template router
 * instead of inheriting the choice. A prepared entry that the user edits
 * and sends from the composer is not affected. */
export function releasePossibilityEntryForTypedTurn(
  store: ConversationSessions,
  id: number,
) {
  const context = conversationEntryForSession(store, id);
  if (!context || !attemptedQuickEntries.has(context)) return;
  setConversationEntryForSession(store, id, {
    intent: 'conversation',
    entryKey: context.entryKey,
  });
  store.setEntryPrompt(id, undefined);
}
