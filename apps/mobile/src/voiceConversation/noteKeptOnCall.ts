import type { LiveConversation } from './liveGeneratedTargets';
import type { LiveSaveOutcome } from './liveSaveCatalog';
import { callRequestId } from './liveSaveAdmission';
import type { LiveStoredSave } from './runLiveStoredSave';
import { deviceUnlocked, unlockedDevice } from './unlockedDevice';

type LineSource = Pick<LiveStoredSave, 'call' | 'openData'> &
  Partial<Pick<LiveStoredSave, 'data'>>;

/** Writes what became of a kept answer or report into the text of the call.
 * A lock may defer the line, but the save itself has already ended. */
export async function noteKeptOnCall(
  { call, data, openData }: LineSource,
  conversation: LiveConversation | undefined,
  outcome: LiveSaveOutcome,
  /** The list identity of a new save. An original that was kept before has none. */
  memoryId?: string,
) {
  if (
    !conversation ||
    outcome === 'nothing_to_save' ||
    // Nobody knows whether it was kept, so the line must not say that it failed.
    outcome === 'unknown' ||
    (outcome === 'saved' && !memoryId)
  )
    return;
  const { store, sessionId } = conversation;
  const held = store.savedReportLease(sessionId);
  const write = async (reopen: boolean) => {
    const lease =
      held ??
      (await store.treatment.begin(sessionId, new AbortController().signal));
    const current = store.savedReportLease(sessionId);
    if (current?.id !== lease.id || current.version !== lease.version) return;
    const writer = (!reopen && data) || (await openData());
    await writer.recordKeptMemory?.(
      {
        requestId: callRequestId(call.callId),
        sessionId: lease.id,
        sessionVersion: lease.version,
      },
      outcome === 'saved' ? memoryId : undefined,
    );
  };
  if (await deviceUnlocked()) {
    await write(false).catch(() => undefined);
    return;
  }
  // The call's outcome can settle now. Only its local status line waits, and
  // it reopens the writer because protected storage can close across a lock.
  unlockedDevice()
    .then(() => write(true))
    .catch(() => undefined);
}
