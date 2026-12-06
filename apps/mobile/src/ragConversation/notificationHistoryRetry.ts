import type { ConversationSessions } from './conversationSessions';
import type { ConversationSession } from './conversationSessionTypes';

type Sessions = Pick<
  ConversationSessions,
  'getSnapshot' | 'subscribe' | 'retryRestore' | 'synchronizeModel'
>;

const settling = (session: ConversationSession) =>
  session.restoring ||
  session.modelSelectionPending ||
  session.historyRetryPending;

/**
 * A notification that lands on a failed first History read runs the same
 * Retry as the History control, at most once per delivery. A read that fails
 * again keeps the visible failure and its Retry; it never loops.
 */
export function createNotificationHistoryRetry(sessions: Sessions) {
  const retried = new Set<string>();
  const watching = new Map<string, () => void>();
  const find = (id: number) =>
    sessions.getSnapshot().sessions.find(value => value.id === id);
  const retry = async (
    delivery: string,
    id: number,
    signal?: AbortSignal,
  ): Promise<boolean> => {
    const session = find(id);
    const failed = session?.restoreFailed || session?.modelSelectionFailed;
    if (
      !session ||
      !failed ||
      settling(session) ||
      signal?.aborted ||
      retried.has(delivery)
    )
      return false;
    retried.add(delivery);
    // The same choice as the History Retry control.
    if (session.modelSelectionFailed) await sessions.synchronizeModel(true);
    else await sessions.retryRestore(id, signal);
    return true;
  };
  return {
    /** Retry now when that History has already failed. */
    now: retry,
    /**
     * Watch the shown root History for a held delivery and retry it once when
     * its first read settles as failed. Selection may replace the held row,
     * so this follows the active Conversation, as the visible Retry does.
     */
    watch(delivery: string, signal?: AbortSignal) {
      if (retried.has(delivery) || watching.has(delivery) || signal?.aborted)
        return;
      let unsubscribe = () => {};
      const stop = () => {
        unsubscribe();
        watching.delete(delivery);
        signal?.removeEventListener('abort', stop);
      };
      const check = () => {
        const snapshot = sessions.getSnapshot();
        const session = find(snapshot.activeId);
        const failed = session?.restoreFailed || session?.modelSelectionFailed;
        if (!session || !failed || settling(session)) return;
        stop();
        retry(delivery, session.id, signal).catch(() => {});
      };
      watching.set(delivery, stop);
      signal?.addEventListener('abort', stop, { once: true });
      unsubscribe = sessions.subscribe(check);
      check();
    },
    /** The delivery reached usable History; stop watching it. */
    release(delivery: string) {
      watching.get(delivery)?.();
    },
  };
}
