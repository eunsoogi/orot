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
  ports: Pick<DietMenuAnalysisPorts, 'check'>,
  session: DietSession,
  request: Omit<DietMenuAnalysisRequest, 'gate'>,
  // May wait for a brief inactive phase to end before it answers.
  current: () => boolean | Promise<boolean> = () => true,
): Promise<boolean> {
  const gate = await ports
    .check(request.trigger)
    .catch(() => ({ status: 'unavailable' }) as const);
  // Registration saves without analysis unless the current transfer is already authorized.
  if (
    gate.status !== 'ready' &&
    !(request.trigger === 'manual' && gate.status === 'consent_required')
  )
    return false;
  if (!(await current())) return false;
  session.update({ analysis: { ...request, gate } });
  return true;
}

/**
 * One meal was saved from the 식단 home: reserve the back destination. The route waits
 * for registration analysis to finish or be skipped before mounting the editor.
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
  readonly isMounted: () => boolean | Promise<boolean>;
  readonly mealId: string;
  readonly notice: string | null;
}) {
  await prepareDietMenuAnalysis(
    ports,
    session,
    { mealIds: [mealId], trigger: 'registration', next: 'detail' },
    isMounted,
  );
  if (!(await isMounted())) {
    session.changed();
    return;
  }
  // Opening the detail retires the retained home's permission to navigate.
  session.changed({ openMealId: mealId, mealNotice: notice, menuResult: null });
  actions.push('diet-meal');
}
