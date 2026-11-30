import type { ConversationEntryContext } from '../aiFeatures/integration/conversationIntent';
import type { ConversationSessions } from './conversationSessions';
import {
  conversationEntryForSession,
  setConversationEntryForSession,
} from './useConversationEntryIntent';

type Completed = Readonly<{
  entry: ConversationEntryContext;
  requestId: string;
}>;

const completions = new WeakMap<ConversationSessions, Map<number, Completed>>();

/** Only a live explicit entry can nominate its own retained response for handoff. */
export function nominateCompletedVisitEntry(
  store: ConversationSessions,
  id: number,
  entry: ConversationEntryContext,
  requestId: string | undefined,
  appointmentId: string,
) {
  if (
    entry.intent !== 'visit-questions' ||
    !requestId ||
    (entry.appointmentId && entry.appointmentId !== appointmentId) ||
    conversationEntryForSession(store, id) !== entry
  )
    return;
  const current = completions.get(store) ?? new Map<number, Completed>();
  current.set(id, { entry, requestId });
  completions.set(store, current);
}

/** A published, retained Visit card proves that the exact entry was fulfilled.
 * Later authorship returns to the ordinary composer; the live card, not stale
 * navigation metadata, supplies any subsequent app-owned appointment. */
export function releaseCompletedVisitEntry(
  store: ConversationSessions,
  id: number,
  requestId: string | undefined,
) {
  const current = completions.get(store);
  const completed = current?.get(id);
  if (
    !completed ||
    completed.requestId !== requestId ||
    conversationEntryForSession(store, id) !== completed.entry
  )
    return;
  current?.delete(id);
  setConversationEntryForSession(store, id, {
    intent: 'conversation',
    entryKey: completed.entry.entryKey,
  });
  store.setEntryPrompt(id, undefined);
}
