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
): void {
  session.update({ openMealId: mealId });
  navigate('diet-meal');
}
