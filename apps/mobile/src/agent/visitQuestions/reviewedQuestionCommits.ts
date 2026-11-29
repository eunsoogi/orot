const listeners = new Map<string, Set<() => void>>();

/** Retained preparation reads only accept invalidations for their exact visit. */
export function subscribeReviewedQuestionCommit(
  appointmentId: string,
  listener: () => void,
) {
  const current = listeners.get(appointmentId) ?? new Set<() => void>();
  current.add(listener);
  listeners.set(appointmentId, current);
  return () => {
    current.delete(listener);
    if (!current.size && listeners.get(appointmentId) === current)
      listeners.delete(appointmentId);
  };
}

export function notifyReviewedQuestionCommit(appointmentId: string) {
  for (const listener of [...(listeners.get(appointmentId) ?? [])]) {
    try {
      listener();
    } catch {
      // Presentation cannot turn a completed persistence transaction into a failure.
    }
  }
}
