import type { RagConversationObserver } from './conversationObserver';
import type { createConversationTurnRetention } from './conversationTurnRetention';
import type { beginOrdinaryConversationMemoryTask } from './ordinaryConversationMemoryTask';

type Task = ReturnType<typeof beginOrdinaryConversationMemoryTask>;
type Turn = Pick<
  ReturnType<typeof createConversationTurnRetention>,
  'ordinaryMemorySource'
>;
type Retained = Pick<
  RagConversationObserver,
  'onRetentionCandidate' | 'onRetentionFailure'
>;

type Candidate = Parameters<
  NonNullable<RagConversationObserver['onRetentionCandidate']>
>;

/** Gives one turn the automatic memory that its task admitted, or none. A sent
 * and a continued turn use the same ports, so both are offered the same saves. */
export const ordinaryMemoryTurn =
  (task: Task) => (retained: Turn, observer: Retained) => {
    if (!task)
      return {
        ...observer,
        authorizeStandingAuthoredMemory: async () => undefined,
        hasStandingAuthoredNote: undefined,
        onRetentionCandidate: async (...args: Candidate) =>
          observer.onRetentionCandidate?.(...args),
      };
    const source = retained.ordinaryMemorySource();
    if (source) task.attach(source);
    return {
      ...observer,
      bindOrdinaryMemorySidecar: task.bindSidecar,
      onOrdinaryMemoryModel: task.ownModel,
      ordinaryMemorySidecarReady: task.sidecarReady,
      hasStandingAuthoredNote: task.hasStandingAuthoredNote,
      authorizeStandingAuthoredMemory: task.authorizeStandingAuthoredMemory,
      async onRetentionCandidate(...[candidate, signal]: Candidate) {
        await observer.onRetentionCandidate?.(candidate, signal);
        task.propose(candidate);
      },
    };
  };
