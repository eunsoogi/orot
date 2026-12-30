import type { LiveConversation } from './liveGeneratedTargets';
import type { LiveSaveOutcome } from './liveSaveCatalog';
import { callRequestId } from './liveSaveAdmission';
import type { LiveStoredSave } from './runLiveStoredSave';

/** Writes what became of a kept answer or report into the text of the call. The
 * save itself is over, so nothing here can change its outcome. */
export async function noteKeptOnCall(
  { call, data }: LiveStoredSave,
  conversation: LiveConversation | undefined,
  outcome: LiveSaveOutcome,
  /** The list identity of a new save. An original that was kept before has none. */
  memoryId?: string,
) {
  const lease = conversation?.store.treatment.lease(conversation.sessionId);
  if (
    !lease ||
    outcome === 'nothing_to_save' ||
    (outcome === 'saved' && !memoryId)
  )
    return;
  await data
    .recordKeptMemory?.(
      { requestId: callRequestId(call.callId), sessionId: lease.id },
      outcome === 'saved' ? memoryId : undefined,
    )
    .catch(() => undefined);
}
