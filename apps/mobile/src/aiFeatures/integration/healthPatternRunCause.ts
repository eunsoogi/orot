import type { MultiAgentRunResult } from '@orot/agent-runtime';
import { ReadRecordDeletedError } from '../../storage/conversationWaitingReads';
import type { RagConversationFailureKind } from '../../ragConversation/outcome';
import { healthPatternFailureKind } from './healthPatternFailureKind';
import type { HealthPatternToolSource } from './healthPatternSharedTools';
import { AiProviderSelectionError } from './provider';
import type {
  PatternResult,
  SelectedHealthPatternOutcome,
} from './selectedHealthPatternTypes';

type Ended = Exclude<SelectedHealthPatternOutcome, PatternResult>;

const failed = (kind: RagConversationFailureKind) =>
  ({ status: 'failed', kind }) as const;
const cancelled = { status: 'cancelled' } as const;

/** Remembers what ended one run. The runtime reports a refused dispatch alike
 * for a replaced model and a failed read, so its status alone cannot name it. */
export function createHealthPatternRunCause(actionCurrent: () => boolean) {
  let selectionReplaced = false;
  let unread = false;
  const reading = async <T>(read: () => Promise<T>) => {
    try {
      return await read();
    } catch (error) {
      unread = true;
      throw error;
    }
  };
  const stopped = (): Ended => {
    if (selectionReplaced || !actionCurrent()) return cancelled;
    return unread ? failed('retrieval_failed') : cancelled;
  };
  return {
    reading,
    stopped,
    selectionCurrent(same: boolean) {
      if (!same) selectionReplaced = true;
      return !selectionReplaced && actionCurrent();
    },
    tools:
      (tools: HealthPatternToolSource): HealthPatternToolSource =>
      source =>
        reading(() => tools(source)),
    /** Undefined when the run produced a result. */
    ended(response: MultiAgentRunResult<unknown>): Ended | undefined {
      if (!actionCurrent() || response.status === 'cancelled') return cancelled;
      if (response.status === 'consent_required') return { status: 'denied' };
      if (response.status === 'result') return undefined;
      return selectionReplaced || unread
        ? stopped()
        : failed(healthPatternFailureKind(response));
    },
    thrown(error: unknown): Ended {
      if (!actionCurrent()) return cancelled;
      if (error instanceof AiProviderSelectionError)
        return {
          status: 'model-unavailable',
          providerErrorCode: error.providerErrorCode,
        };
      if (error instanceof ReadRecordDeletedError)
        return failed('read_record_deleted');
      return failed(unread ? 'retrieval_failed' : 'validation_failed');
    },
  };
}
