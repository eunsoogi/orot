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
const failed = (session: ConversationSession) =>
  Boolean(session.restoreFailed || session.modelSelectionFailed);

/**
 * A notification that lands on a failed first History read runs the same
 * Retry as the History control, at most once per delivery and only for the
 * notification's own Conversation. A read that fails again keeps the visible
 * failure and its Retry; it never loops, and it never touches another one.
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
    if (
      !session ||
      !failed(session) ||
      settling(session) ||
      session.busy ||
      signal?.aborted ||
      retried.has(delivery)
    )
      return false;
    // Selection belongs to the shown Conversation; a failed selection of a
    // hidden one is never retried through another, possibly busy, session.
    const selection = Boolean(session.modelSelectionFailed);
    if (selection && sessions.getSnapshot().activeId !== id) return false;
    retried.add(delivery);
    // The same choice as the History Retry control.
    if (selection) await sessions.synchronizeModel(true);
    else await sessions.retryRestore(id, signal);
    return true;
  };
  return {
    /** Retry that exact Conversation now when its History has failed. */
    now: retry,
    /**
     * Watch the notification's own Conversation while its delivery is held,
     * and retry it once when its first read settles as failed. `target`
     * resolves that Conversation (it may be re-created by its own selection);
     * `held` confirms the delivery is still pending. Switching to another
     * existing Conversation, dismissal, release or cancellation stops it.
     */
    watch(
      delivery: string,
      input: {
        target: () => number | undefined;
        held: () => Promise<boolean>;
        signal?: AbortSignal;
      },
    ) {
      const { signal } = input;
      // A redelivery replaces the earlier watch with its current target.
      watching.get(delivery)?.();
      if (retried.has(delivery) || signal?.aborted) return;
      const start = sessions.getSnapshot();
      const existing = new Set(start.sessions.map(row => row.id));
      let unsubscribe = () => {};
      let checking = false;
      const stop = () => {
        unsubscribe();
        if (watching.get(delivery) === stop) watching.delete(delivery);
        signal?.removeEventListener('abort', stop);
      };
      const ready = () => {
        const id = input.target();
        const session = id === undefined ? undefined : find(id);
        return session && failed(session) && !settling(session)
          ? session.id
          : undefined;
      };
      const check = () => {
        if (watching.get(delivery) !== stop) return;
        // Resolve on every publication, so the target sees each transition.
        const id = input.target();
        if (checking) return;
        const activeId = sessions.getSnapshot().activeId;
        // The user moved to another Conversation that already existed.
        if (
          activeId !== start.activeId &&
          activeId !== id &&
          existing.has(activeId)
        )
          return stop();
        if (ready() === undefined) return;
        checking = true;
        input
          .held()
          .then(held => {
            checking = false;
            if (!held || signal?.aborted) return stop();
            const target = ready();
            if (target === undefined) return;
            stop();
            retry(delivery, target, signal).catch(() => {});
          })
          .catch(() => {
            checking = false;
            stop();
          });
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
