/** One group of listeners. A screen cannot undo a stored change. */
function changeEvents() {
  const listeners = new Set<(value: string) => void>();
  return {
    subscribe(listener: (value: string) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    publish(value: string) {
      for (const listener of [...listeners]) {
        try {
          listener(value);
        } catch {
          /* The other listeners still hear it. */
        }
      }
    },
  };
}

/** Tells the shown answers that their status lines changed. It carries the
 * request and no text. */
export const {
  subscribe: subscribeConversationChanges,
  publish: publishConversationChanges,
} = changeEvents();

/** Tells the screens and the reminders of a kind of record, such as an
 * appointment, that a conversation changed one. */
export const {
  subscribe: subscribeChangedRecords,
  publish: publishChangedRecord,
} = changeEvents();
