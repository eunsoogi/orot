import type { SqlDatabase } from '@orot/storage';
import type { SelectedPossibilityAdmission } from './selectedPossibilityAdmission';

/** A retained detail asks only whether its exact database owner and request
 * still hold. It takes no writer epoch, so an unrelated write (such as a
 * Conversation tool event) cannot retire the displayed original. Committed
 * deletions, clears and hidden sessions reach the detail through their
 * committed-change events. */
export function retainedDisplayOwner(
  database: SqlDatabase,
  signal: AbortSignal,
  admission: SelectedPossibilityAdmission | undefined,
) {
  const continuity = admission?.overviewContinuity;
  if (!admission || !continuity) return undefined;
  const owns = () =>
    !signal.aborted &&
    continuity.owns(database) &&
    admission.isCurrentDatabase(database);
  return {
    current: owns,
    renderCurrent: owns,
    confirm: async () => owns(),
    dispose: () => {},
    retain: async () => owns(),
  };
}
