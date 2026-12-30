import { RejectedToolSourceError } from '../storage/toolEventWriteDiagnostic';
import { observeToolRetention } from './conversationToolRetentionDiagnostic';
import type { ConversationTurnRetentionInput } from './conversationTurnRetentionInput';
import { bindScopedToolOwner } from '../storage/scopedToolWriter';
import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';
export async function recordConversationToolEvent(
  input: ConversationTurnRetentionInput,
  event: import('@orot/agent-runtime').ConversationToolEvent,
) {
  if (!input.storage.appendToolEvent)
    return observeToolRetention('tool_event_adapter', async () => {
      throw new Error('Tool event storage is unavailable.');
    });
  let captured;
  const owner = {
    sessionId: input.sessionId,
    messageId: input.turnId,
    sessionVersion: input.sessionVersion ?? 0,
  };
  const discard = (onlyStarted = false) =>
    observeToolRetention('tool_event_discard', async () => {
      await input.storage.discardToolEvent?.({
        ...owner,
        operationRunId: event.operationRunId,
        callId: event.callId,
        ...(onlyStarted && { started: { createdAt: input.createdAt, event } }),
      });
    });
  try {
    captured = await observeToolRetention('tool_event_capture', async () =>
      input.captureToolSources
        ? input.captureToolSources(event, input.sessionId)
        : { event, dependencies: [] },
    );
  } catch (error) {
    // Drop the incomplete record rather than misreporting the real tool outcome.
    await discard();
    throw error;
  }
  try {
    bindScopedToolOwner(captured.event, captured.dependencies, owner);
    await observeToolRetention('tool_event_write', () =>
      input.storage.appendToolEvent!({
        ...owner,
        createdAt: input.createdAt,
        ...captured,
      }),
    );
    if (input.onToolEventStored)
      await observeToolRetention('tool_event_bind', () =>
        input.onToolEventStored!(captured.event, input.sessionId),
      );
  } catch (error) {
    if (error instanceof RetainedSourceInvalidError) await discard();
    if (error instanceof RejectedToolSourceError && event.status !== 'started')
      await discard(true);
    throw error;
  }
}
