import type {
  MultiAgentInvocation,
  MultiAgentProgressEvent,
  MultiAgentResponderStreamEvent,
} from '@orot/agent-runtime';
import { t } from '../i18n';

export type AiWorkflowObserver = Pick<
  MultiAgentInvocation,
  'onProgress' | 'onTaskStreamEvent' | 'onToolEvent'
> &
  Pick<
    import('../ragConversation/conversationObserver').RagConversationObserver,
    | 'onProviderReceipt'
    | 'onReviewedOpening'
    | 'expectedConversationModel'
    | 'onExecutionState'
    | 'suppressContextualOpening'
  >;

/** Converts typed runtime phases to safe copy without showing search terms or evidence text. */
export function workflowProgressLabel(event: MultiAgentProgressEvent): string {
  if (event.type === 'model_started') {
    if (event.phase === 'evidence_research')
      return t('aiActivity.phase.research');
    if (event.phase === 'revised_response')
      return t('aiActivity.phase.revised');
    return t('aiActivity.phase.response');
  }
  if (event.status === 'completed') return t('aiActivity.evidence.completed');
  if (event.status === 'failed') return t('aiActivity.evidence.failed');
  if (event.status === 'cancelled') return t('aiActivity.evidence.cancelled');
  return t('aiActivity.evidence.started');
}

/** Applies replacement-aware task text while keeping structured model output private. */
export function applyWorkflowStreamEvent(
  current: string,
  event: MultiAgentResponderStreamEvent,
): string {
  // An initial reply is not a streamed answer and must never enter saved partial previews.
  if (
    event.type === 'initial_response' ||
    event.type === 'steering_applied' ||
    event.type === 'steering_availability' ||
    event.type === 'layout_skeleton'
  )
    return current;
  if (event.type === 'started') return event.keepsDraft ? current : '';
  return event.type === 'text_delta' ? current + event.text : event.text;
}
