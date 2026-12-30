import type { MultiAgentRunResult } from '@orot/agent-runtime';
import type { GroundedRagAnswer } from './task';
import type { RagConversationOutcome } from './service';
import { t } from '../i18n';

export const HISTORICAL_ARTIFACT_MESSAGE = t(
  'ragConversation.conversation.historicalArtifactNotice',
);

/** Keep generated prose out of conversation history. The link opens the saved
 * artifact, which says so when it is gone by then. */
export function historicalArtifactOutcome({
  citations,
}: Extract<
  MultiAgentRunResult<GroundedRagAnswer>,
  { status: 'result' }
>): RagConversationOutcome {
  return citations.some(
    reference => reference.sourceKind !== 'generated_artifact',
  )
    ? { status: 'insufficient' }
    : { status: 'answer', answer: HISTORICAL_ARTIFACT_MESSAGE, citations };
}
