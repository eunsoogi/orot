const listeners = new Set<(requestId: string) => void>();

/** Tells the shown answers that their status lines changed. It carries no text. */
export function subscribeConversationChanges(
  listener: (requestId: string) => void,
) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function publishConversationChanges(requestId: string) {
  for (const listener of [...listeners]) {
    try {
      listener(requestId);
    } catch {
      /* A screen cannot undo a stored change. */
    }
  }
}
