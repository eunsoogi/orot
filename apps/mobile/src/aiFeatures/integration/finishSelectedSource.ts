import { finishRagConversation } from './finishRagConversation';
import type { selectedSourceRetention } from './selectedSourceRetention';
import type { RagConversationOutcome } from '../../ragConversation/outcome';

/** Return only citations that the matching selected-source owner committed. */
export async function finishSelectedSource(
  outcome: RagConversationOutcome,
  signal: AbortSignal,
  retention: ReturnType<typeof selectedSourceRetention>['retention'],
  protectedCurrent: () => Promise<boolean>,
  getArchived: ReturnType<typeof selectedSourceRetention>['getArchived'],
  keepRetained: boolean,
) {
  const finished = await finishRagConversation({
    outcome,
    retention,
    signal,
    publicSearch: { status: 'unavailable' },
    continuation: false,
    skipPublicSearchNotice: true,
    reportIsCurrent: protectedCurrent,
    keepRetained,
  });
  const archived = getArchived();
  return finished.status === 'answer'
    ? {
        ...finished,
        citations: [],
        ...(archived ? { committedRecordingCitations: archived } : {}),
      }
    : finished;
}
