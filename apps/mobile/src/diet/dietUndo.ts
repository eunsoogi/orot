import type { DietRepository } from './dietRepository';
import type { DietSession } from './dietSession';

/** How long "실행 취소" stays available after a meal is deleted. */
export const DIET_UNDO_MS = 6_000;

// The period belongs to the session, not to a screen: leaving the home screen or
// unmounting it neither stops nor restarts it.
type Offer = {
  readonly repository: DietRepository;
  readonly mealId: string;
  readonly wallDeadline: number;
  readonly monotonicDeadline: number;
  restoring: boolean;
  expired: boolean;
};
const offers = new WeakMap<DietSession, Offer>();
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
  const previous = offers.get(session);
  if (earlier && earlier !== mealId && !previous?.restoring)
    (previous?.repository ?? repository)
      .commitDelete(earlier)
      .catch(() => undefined);
  const offer = {
    repository,
    mealId,
    wallDeadline: Date.now() + DIET_UNDO_MS,
    monotonicDeadline: performance.now() + DIET_UNDO_MS,
    restoring: false,
    expired: false,
  };
  offers.set(session, offer);
  session.changed({ ...change, pendingUndoMealId: mealId });
  timers.set(
    session,
    setTimeout(() => {
      timers.delete(session);
      offer.expired = true;
      if (!offer.restoring) expire(session, offer);
    }, DIET_UNDO_MS),
  );
}

function expire(session: DietSession, offer: Offer) {
  if (
    offers.get(session) !== offer ||
    session.getState().pendingUndoMealId !== offer.mealId
  )
    return;
  stopTimer(session);
  offers.delete(session);
  session.update({ pendingUndoMealId: null });
  offer.repository.commitDelete(offer.mealId).catch(() => undefined);
}

function hasExpired(offer: Offer) {
  return (
    offer.expired ||
    Date.now() >= offer.wallDeadline ||
    performance.now() >= offer.monotonicDeadline
  );
}

/** Restores the pending meal. Resolves false when the restore could not be saved. */
export async function undoMealDelete(
  session: DietSession,
  repository: DietRepository,
): Promise<boolean> {
  const { pendingUndoMealId: mealId } = session.getState();
  const offer = offers.get(session);
  if (
    !mealId ||
    !offer ||
    offer.mealId !== mealId ||
    offer.repository !== repository
  )
    return false;
  if (offer.restoring) return false;
  // After suspension, a queued press can arrive before the expiry timer.
  if (hasExpired(offer)) {
    expire(session, offer);
    return false;
  }
  offer.restoring = true;
  try {
    await repository.undoDelete(mealId);
    if (
      offers.get(session) !== offer ||
      session.getState().pendingUndoMealId !== mealId
    )
      return false;
    stopTimer(session);
    offers.delete(session);
    session.changed({ pendingUndoMealId: null });
    return true;
  } catch {
    if (hasExpired(offer)) expire(session, offer);
    return false;
  } finally {
    offer.restoring = false;
  }
}
