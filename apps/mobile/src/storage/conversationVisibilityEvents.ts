/** A committed final deletion; undefined: an unspecified archive change. */
export type ConversationVisibilityChange = 'deleted';
/** Receives the changed session ID when the emitter knows it. Undefined
 * means any conversation may have changed. */
type Listener = (
  sessionId?: string,
  change?: ConversationVisibilityChange,
  databaseOwner?: object,
) => void;
const listeners = new Set<Listener>();

/** The shared protected archive can invalidate metadata without publishing
 * identifiers, so listeners must treat a missing session ID as a change to
 * every conversation. */
export function subscribeConversationVisibility(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Committed visibility changes stand even if a route listener is already gone. */
export function notifyConversationVisibilityChanged(
  sessionId?: string,
  change?: ConversationVisibilityChange,
  databaseOwner?: object,
) {
  for (const listener of listeners) {
    try {
      listener(sessionId, change, databaseOwner);
    } catch {
      // One UI listener cannot undo the archive transaction or block another.
    }
  }
}
