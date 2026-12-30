import type { createConversationArtifactStorage } from '../storage/conversationArtifactStorage';

/** Protected storage capabilities and the immutable lease for one retained turn. */
export type ConversationTurnRetentionInput = {
  readonly storage: Pick<
    ReturnType<typeof createConversationArtifactStorage>,
    'append'
  > &
    Partial<
      Pick<
        ReturnType<typeof createConversationArtifactStorage>,
        | 'openWorkflowContinuation'
        | 'admitAutomaticDailyReportMemory'
        | 'bookmarkCompletedDailyReport'
        | 'appendToolEvent'
        | 'discardToolEvent'
        | 'startRequest'
        | 'completeLocalClarification'
        | 'writeReviewedOpening'
        | 'interruptRequest'
        | 'retireReturnedTypedRequest'
        | 'proveReturnedTypedRequestAbsent'
        | 'listInterruptedRequests'
        | 'invalidatePreview'
        | 'preparePreview'
        | 'writePreview'
      >
    >;
  readonly hideStorage?: ReturnType<typeof createConversationArtifactStorage>;
  readonly sessionId: string;
  readonly turnId: string;
  readonly createdAt: string;
  readonly restored?: true;
  readonly sessionVersion?: number;
  readonly captureToolSources?: (
    event: import('@orot/agent-runtime').ConversationToolEvent,
    sessionId: string,
  ) => Promise<{
    event: import('@orot/agent-runtime').ConversationToolEvent;
    dependencies: import('../storage/conversationToolLineage').ToolLineage;
  }>;
  /** Runs once after an answer is stored, also after a retried save. */
  readonly onAnswerStored?: import('../memory/conversationMemoryPort').ApplyConversationChanges;
  readonly onToolEventStored?: (
    event: import('@orot/agent-runtime').ConversationToolEvent,
    sessionId: string,
  ) => Promise<void>;
};
