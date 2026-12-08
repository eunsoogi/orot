import type { DietRepository } from './dietRepository';
import type { DietSession } from './dietSession';

/** How long "실행 취소" stays available after a meal is deleted. */
export const DIET_UNDO_MS = 6_000;

// The period belongs to the session, not to a screen: leaving the home screen or
// unmounting it neither stops nor restarts it.
const timers = new WeakMap<DietSession, ReturnType<typeof setTimeout>>();

function stopTimer(session: DietSession) {
  const timer = timers.get(session);
  if (timer !== undefined) clearTimeout(timer);
  timers.delete(session);
}

/**
 * Offers undo for a meal that was just deleted. Only the latest deletion keeps undo; an
 * earlier one is committed now. A failed commit stays marked and the next launch commits it.
 */
export function startMealUndo(
  session: DietSession,
  repository: DietRepository,
  mealId: string,
  change: Parameters<DietSession['changed']>[0] = {},
) {
  stopTimer(session);
  const earlier = session.getState().pendingUndoMealId;
  if (earlier && earlier !== mealId)
    repository.commitDelete(earlier).catch(() => undefined);
  session.changed({ ...change, pendingUndoMealId: mealId });
  timers.set(
    session,
    setTimeout(() => {
      timers.delete(session);
      if (session.getState().pendingUndoMealId !== mealId) return;
      session.update({ pendingUndoMealId: null });
      repository.commitDelete(mealId).catch(() => undefined);
    }, DIET_UNDO_MS),
  );
}

/** Restores the pending meal. Resolves false when the restore could not be saved. */
export async function undoMealDelete(
  session: DietSession,
  repository: DietRepository,
): Promise<boolean> {
  const mealId = session.getState().pendingUndoMealId;
  if (!mealId) return true;
  stopTimer(session);
  session.update({ pendingUndoMealId: null });
  try {
    await repository.undoDelete(mealId);
    session.changed();
    return true;
  } catch {
    return false;
  }
}
