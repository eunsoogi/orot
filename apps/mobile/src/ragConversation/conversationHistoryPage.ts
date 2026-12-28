import type { RestoredTurn } from './conversationRestoredTurn';
import type { RetainedConversationTask } from './conversationTaskState';

/** A cursor contains only ordering metadata and the protected session lease version. */
export type ConversationHistoryCursor = {
  readonly createdAt: string;
  readonly id: string;
  readonly kind: 'turn' | 'task';
  readonly version: number;
};
export type ConversationHistoryPage = {
  readonly turns: readonly RestoredTurn[];
  readonly taskCards: readonly RetainedConversationTask[];
  readonly nextCursor: ConversationHistoryCursor | null;
};
export type ReadConversationHistoryPage = (
  id: string,
  signal: AbortSignal,
  cursor?: ConversationHistoryCursor,
) => Promise<ConversationHistoryPage>;

/** Initial saved display only: return a final publication assertion, not consent. */
export type ConversationInitialPageAdmission = {
  wait(signal: AbortSignal): Promise<() => void>;
};

/** Local page-reader stage and cancellation ownership, never persisted. */
export type ConversationHistoryReaderOwner = {
  durableId: string;
  cursor?: ConversationHistoryCursor;
  /** Place in the joined reading. The cursor above stays unset meanwhile. */
  joinedCursor?: import('../storage/conversationJoinedTimeline').JoinedTimelineCursor;
  initialized: boolean;
  exhausted: boolean;
  nextId: number;
  displayAdmission?: () => boolean;
  initialAdmission?: ConversationInitialPageAdmission;
  readonly canonicalInitial?: boolean;
  controller?: AbortController;
  /** Ends the watch over the shown earlier conversations. */
  watch?: AbortController;
  flight?: Promise<void>;
};

/** Keep the canonical marker after a failed flight so a later retry cannot bypass fresh admission. */
export function createHistoryReaderOwner(
  durableId: string,
  displayAdmission?: () => boolean,
  initialAdmission?: ConversationInitialPageAdmission,
): ConversationHistoryReaderOwner {
  return {
    durableId,
    displayAdmission,
    initialAdmission,
    canonicalInitial: Boolean(initialAdmission),
    initialized: false,
    exhausted: false,
    nextId: 0,
  };
}
