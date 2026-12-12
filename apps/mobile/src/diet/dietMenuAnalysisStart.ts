import type { DietMenuAnalysisPorts } from './dietMenuAnalysisPorts';
import type { DietRouteActions } from './dietRouteActions';
import type { DietMenuAnalysisRequest, DietSession } from './dietSession';

/**
 * Runs the checks before the analysis screen (SPEC 3.3) and stores its request when they
 * pass. Resolves false when the screen should not open: automatic analysis is off, no
 * model or one without photo input is chosen, or the check itself failed. Those cases are
 * silent here; the meal detail explains them in its menu area.
 */
export async function prepareDietMenuAnalysis(
  ports: DietMenuAnalysisPorts,
  session: DietSession,
  request: Omit<DietMenuAnalysisRequest, 'gate'>,
  current: () => boolean = () => true,
): Promise<boolean> {
  const gate = await ports
    .check(request.trigger)
    .catch(() => ({ status: 'unavailable' }) as const);
  if (gate.status !== 'ready' && gate.status !== 'consent_required')
    return false;
  if (!current()) return false;
  session.update({ analysis: { ...request, gate } });
  return true;
}

/**
 * One meal was saved from the 식단 home: its detail opens, and the analysis screen opens
 * above it when the checks pass, so finishing or skipping lands on the detail.
 */
export async function openSavedMeal({
  ports,
  session,
  actions,
  isMounted,
  mealId,
  notice,
}: {
  readonly ports: DietMenuAnalysisPorts;
  readonly session: DietSession;
  readonly actions: DietRouteActions;
  readonly isMounted: () => boolean;
  readonly mealId: string;
  readonly notice: string | null;
}) {
  await prepareDietMenuAnalysis(
    ports,
    session,
    { mealIds: [mealId], trigger: 'registration', next: 'detail' },
    isMounted,
  );
  if (!isMounted()) {
    session.changed();
    return;
  }
  // Opening the detail retires the retained home's permission to navigate.
  session.changed({ openMealId: mealId, mealNotice: notice, menuResult: null });
  actions.push('diet-meal');
}
