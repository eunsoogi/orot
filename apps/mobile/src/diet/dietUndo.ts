import type { DietRepository } from './dietRepository';
import type { DietSession } from './dietSession';

/** How long "실행 취소" stays available after a meal is deleted. */
export const DIET_UNDO_MS = 6_000;

// The period belongs to the session, not to a screen: leaving the home screen or
// unmounting it neither stops nor restarts it.
const timers = new WeakMap<DietSession, ReturnType<typeof setTimeout>>();

// A single undo action covers all meals selected in one confirmation.
const groups = new WeakMap<DietSession, readonly string[]>();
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
  group: readonly string[] = [mealId],
) {
  stopTimer(session);
  const earlier = session.getState().pendingUndoMealId;
  if (earlier && earlier !== mealId)
    for (const id of groups.get(session) ?? [earlier])
      repository.commitDelete(id).catch(() => undefined);
  groups.set(session, group);
  session.changed({ ...change, pendingUndoMealId: mealId });
  timers.set(
    session,
    setTimeout(() => {
      timers.delete(session);
      if (session.getState().pendingUndoMealId !== mealId) return;
      session.update({ pendingUndoMealId: null });
      groups.delete(session);
      for (const id of group)
        repository.commitDelete(id).catch(() => undefined);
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
  const ids = groups.get(session) ?? [mealId];
  groups.delete(session);
  const restored = await Promise.allSettled(
    ids.map(id => repository.undoDelete(id)),
  );
  session.changed();
  return restored.every(r => r.status === 'fulfilled');
}
