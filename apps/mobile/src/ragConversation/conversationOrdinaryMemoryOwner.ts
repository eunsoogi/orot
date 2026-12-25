import type { ConversationExecutionAdapter } from './conversationExecutionLease';
import type { ConversationSession } from './conversationSessionTypes';
import type { RagConversationObserver } from './service';
import {
  beginOrdinaryConversationMemoryTask,
  type OrdinaryConversationMemoryPort,
} from './ordinaryConversationMemoryTask';
import type { createConversationTurnRetention } from './conversationTurnRetention';

type Task = NonNullable<ReturnType<typeof beginOrdinaryConversationMemoryTask>>;
type Turn = ReturnType<typeof createConversationTurnRetention>;

/** Optional detached local writes keep their own session ownership after reply
 * presentation. Removing/replacing that session cannot leave a grant behind.
 * A memory whose app was left stays open here until the person returns. Every
 * finished answer keeps its memory, however many are held: they are written one
 * after another in the order of the answers, so only one write is open. */
export function createConversationOrdinaryMemoryOwner(
  port: OrdinaryConversationMemoryPort | undefined,
  app: {
    readonly execution?: ConversationExecutionAdapter;
    /** Changes whenever another conversation is chosen, also after going back. */
    readonly activeSelection?: (id: number) => number | undefined;
    readonly find?: (id: number) => ConversationSession | undefined;
    readonly update?: (
      id: number,
      change: Pick<ConversationSession, 'memoryHeld'>,
    ) => void;
  } = {},
) {
  const draft = new Map<number, Task>();
  /** The memories of finished answers, oldest first. Each promise settles, and
   * never fails, once that memory and all before it are saved or dropped. */
  const displayed = new Map<number, Map<Task, Promise<unknown> | undefined>>();
  /** Finished answers whose setting was confirmed as on. */
  const granted = new WeakSet<Task>();
  const retireDraft = (id: number, task = draft.get(id)) => {
    if (!task || draft.get(id) !== task) return;
    draft.delete(id);
    task.discard();
  };
  const retireDisplayed = (id: number, task: Task) => {
    const active = displayed.get(id);
    if (!active?.delete(task)) return;
    if (!active.size) displayed.delete(id);
    task.discard();
  };
  const discard = (id: number) => {
    retireDraft(id);
    for (const task of displayed.get(id)?.keys() ?? [])
      retireDisplayed(id, task);
  };
  /** The screen checks the model after a return only once nothing is held. */
  const publishHeld = (id: number) => {
    const memoryHeld = displayed.has(id);
    const session = app.find?.(id);
    if (session && Boolean(session.memoryHeld) !== memoryHeld)
      app.update?.(id, { memoryHeld });
  };
  /** The conversation and its model as they are at the send. */
  const captureConversation = (id: number) => {
    const selection = app.activeSelection?.(id);
    const model = app.find?.(id)?.modelSelectionAdmissionRevision;
    return () => {
      const session = app.find?.(id);
      return (
        app.activeSelection?.(id) === selection &&
        session?.modelSelectionAdmissionRevision === model &&
        !session?.quarantined
      );
    };
  };
  return {
    discard,
    /** The request that is under way was stopped, steered or ended. Answers that
     * finished before it keep their memories; a finishing answer that is stopped
     * drops its own through its signal. */
    discardRequest: (id: number) => retireDraft(id),
    dispose: () => {
      for (const id of draft.keys()) discard(id);
      for (const id of displayed.keys()) discard(id);
    },
    begin(
      id: number,
      question: string,
      admissionSignal: AbortSignal,
      ordinary: boolean | 'quick-choice' | 'spoken',
    ) {
      // A new send replaces only an undisplayed proposal. The previous
      // displayed completion still owns its existing detached settlement.
      if (ordinary === 'quick-choice') {
        // The proven same-session choice cannot nominate or borrow a grant.
        // Only older displayed completions may settle using their own proof.
        retireDraft(id);
        for (const task of displayed.get(id)?.keys() ?? [])
          if (!granted.has(task)) retireDisplayed(id, task);
        return;
      }
      if (!ordinary) {
        discard(id);
        return;
      }
      retireDraft(id);
      const task =
        port &&
        beginOrdinaryConversationMemoryTask(
          port,
          question,
          admissionSignal,
          app.execution,
        );
      if (!task)
        return {
          discard() {},
          show() {},
          wrap(
            _retained: Pick<Turn, 'ordinaryMemorySource'>,
            observer: Pick<
              RagConversationObserver,
              'onRetentionCandidate' | 'onRetentionFailure'
            >,
          ) {
            return {
              ...observer,
              authorizeStandingAuthoredMemory: async () => undefined,
              hasStandingAuthoredNote: undefined,

              async onRetentionCandidate(
                ...args: Parameters<
                  NonNullable<RagConversationObserver['onRetentionCandidate']>
                >
              ) {
                await observer.onRetentionCandidate?.(...args);
              },
            };
          },
        };
      draft.set(id, task);
      const sameConversation = captureConversation(id);
      return {
        discard: () => retireDraft(id, task),
        wrap(
          retained: Pick<Turn, 'ordinaryMemorySource'>,
          observer: Pick<
            RagConversationObserver,
            'onRetentionCandidate' | 'onRetentionFailure'
          >,
        ) {
          const source = retained.ordinaryMemorySource();
          if (source) task.attach(source);
          return {
            ...observer,
            bindOrdinaryMemorySidecar: task.bindSidecar,
            onOrdinaryMemoryModel: task.ownModel,
            ordinaryMemorySidecarReady: task.sidecarReady,
            hasStandingAuthoredNote: task.hasStandingAuthoredNote,
            authorizeStandingAuthoredMemory:
              task.authorizeStandingAuthoredMemory,
            async onRetentionCandidate(
              ...[candidate, signal]: Parameters<
                NonNullable<RagConversationObserver['onRetentionCandidate']>
              >
            ) {
              await observer.onRetentionCandidate?.(candidate, signal);
              task.propose(candidate);
            },
          };
        },
        show() {
          if (draft.get(id) !== task) return;
          if (!task.hasPendingProposal()) {
            retireDraft(id, task);
            return;
          }
          draft.delete(id);
          const active = displayed.get(id) ?? new Map<Task, Promise<unknown>>();
          const previous = [...active.values()].at(-1);
          displayed.set(id, active);
          active.set(task, undefined);
          const settled = task.finish(
            () => sameConversation() && displayed.get(id)?.has(task) === true,
            async () => {
              granted.add(task);
              // A failed or refused save settles too, so it never holds back the
              // next one. Every check runs again right before the write.
              await previous;
              return true;
            },
          );
          active.set(task, Promise.all([previous, settled]));
          settled.finally(() => {
            retireDisplayed(id, task);
            publishHeld(id);
          });
          publishHeld(id);
        },
      };
    },
  };
}
