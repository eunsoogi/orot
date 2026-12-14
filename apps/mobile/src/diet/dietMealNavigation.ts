import { useEffect } from 'react';
import type { DietRouteActions } from './dietRouteActions';
import type { DietSession } from './dietSession';

/**
 * Opens a meal's detail. Routes carry no params, so the meal goes to the session first
 * and the detail that mounts next keeps it (see `MealDetailRoute`). `push` puts the meal
 * above the current screen, so Back returns there, also from one meal to another (#3318).
 */
export function openMealDetail(
  session: DietSession,
  navigate: DietRouteActions['push'] | DietRouteActions['replace'],
  mealId: string,
  originCardCount?: number,
): void {
  session.update({
    openMealId: mealId,
    openMealGrid: originCardCount ? { mealId, count: originCardCount } : null,
  });
  navigate('diet-meal');
}

// The meals of the details on the stack, bottom first. Lower screens stay mounted, so
// mount order is stack order.
const openDetails = new WeakMap<DietSession, string[]>();

/** Keeps `mealId` on the session's list of open details while its screen is mounted. */
export function useOpenMealDetail(
  session: DietSession,
  mealId: string | null,
): void {
  useEffect(() => {
    if (!mealId) return;
    const open = openDetails.get(session) ?? [];
    openDetails.set(session, [...open, mealId]);
    return () => {
      const current = openDetails.get(session) ?? [];
      const index = current.lastIndexOf(mealId);
      openDetails.set(
        session,
        current.filter((_, at) => at !== index),
      );
    };
  }, [session, mealId]);
}

/**
 * Follows a link from one meal's detail to another. When that meal is the detail directly
 * below, as in A → B → A, Back returns to it instead of stacking a second copy (#3388).
 */
export function openLinkedMeal(
  session: DietSession,
  actions: Pick<DietRouteActions, 'push' | 'onBack'>,
  mealId: string,
): void {
  const open = openDetails.get(session) ?? [];
  if (open.length > 1 && open[open.length - 2] === mealId) {
    session.update({ openMealId: mealId });
    actions.onBack().catch(() => undefined);
    return;
  }
  openMealDetail(session, name => actions.push(name), mealId);
}
