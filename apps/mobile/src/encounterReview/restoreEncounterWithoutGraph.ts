import { readSavedLongEncounter } from '../agent/encounter/savedLongEncounter';
import type { ReviewResult } from './controller';
import type { ReviewDiagnosticAttempt } from './diagnostics';

/** A missing graph can reopen a committed long review, never replay a
 * decision or initiate extraction. Unsaved graphless attempts stay unavailable. */
export async function restoreEncounterWithoutGraph(
  read: Parameters<typeof readSavedLongEncounter>[0],
  mayRestore: boolean,
  diagnostics?: ReviewDiagnosticAttempt,
): Promise<ReviewResult> {
  if (mayRestore) {
    diagnostics?.stage('approval_receipt');
    const recordIds = await readSavedLongEncounter(read);
    if (read.signal.aborted) return { status: 'cancelled' };
    if (recordIds) return { status: 'saved', recordIds };
  }
  diagnostics?.unavailable('checkpoint_lookup');
  return { status: 'unavailable' };
}
