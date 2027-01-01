import type { AlbumRetrySelection } from './albumRetrySelection';
import type { DietMenuAnalysisPorts } from './dietMenuAnalysisPorts';
import type { DietRouteActions } from './dietRouteActions';
import type { DietMenuAnalysisRequest, DietSession } from './dietSession';
import type { MealMenuRecognitionGate } from './mealMenuRecognitionGate';
import type { DietJobAccess } from './useDietJobAccess';

/**
 * Runs the checks before the analysis screen (SPEC 3.3), stores its request when they
 * pass and returns the check. `null` means that the screen should not open although the
 * check passed, because the opener is gone. Every other result is silent here; the meal
 * detail explains it in its menu area.
 */
export async function prepareDietMenuAnalysis(
  ports: Pick<DietMenuAnalysisPorts, 'check'>,
  session: DietSession,
  request: Omit<DietMenuAnalysisRequest, 'gate'>,
  // May wait for a brief inactive phase to end before it answers.
  current: () => boolean | Promise<boolean> = () => true,
): Promise<MealMenuRecognitionGate | null> {
  const gate = await ports
    .check(request.trigger)
    .catch(() => ({ status: 'unavailable' }) as const);
  if (gate.status !== 'ready') return gate;
  if (!(await current())) return null;
  session.update({ analysis: { ...request, gate } });
  return gate;
}

/**
 * The check of work that outlasts a lock. While the device is locked the stored switch,
 * model or consent can be unreadable, or read as missing, so only an answer that no
 * background or lock broke counts.
 */
export function checkThroughInterruptions(
  ports: Pick<DietMenuAnalysisPorts, 'check'>,
  access: Pick<DietJobAccess, 'run'>,
  signal: AbortSignal,
): Pick<DietMenuAnalysisPorts, 'check'> {
  return {
    check: trigger =>
      access.run(
        signal,
        () => ports.check(trigger),
        gate => gate.status === 'ready',
      ),
  };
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
  albumRetry,
}: {
  readonly ports: Pick<DietMenuAnalysisPorts, 'check'>;
  readonly session: DietSession;
  readonly actions: DietRouteActions;
  readonly isMounted: () => boolean | Promise<boolean>;
  readonly mealId: string;
  readonly notice: string | null;
  readonly albumRetry?: AlbumRetrySelection;
}) {
  await prepareDietMenuAnalysis(
    ports,
    session,
    { mealIds: [mealId], trigger: 'registration', next: 'detail' },
    isMounted,
  );
  if (!(await isMounted())) {
    session.changed();
    return false;
  }
  // Opening the detail retires the retained home's permission to navigate.
  const carried = albumRetry?.items.length
    ? { mealId, selection: albumRetry }
    : null;
  session.changed({
    openMealId: mealId,
    mealNotice: notice,
    menuResult: null,
    mealAlbumRetry: carried,
  });
  const opened = Boolean(actions.push('diet-meal'));
  if (!opened && session.getState().mealAlbumRetry === carried)
    session.update({ mealAlbumRetry: null });
  return opened;
}
