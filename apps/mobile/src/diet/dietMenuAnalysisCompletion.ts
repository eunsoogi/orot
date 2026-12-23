import { t } from '../i18n';
import { announceMealsSaved } from './dietPrompts';
import type { DietMenuAnalysisRequest, DietSession } from './dietSession';
import type { MealMenuRecognitionRun } from './mealMenuRecognition';

/**
 * The one line the saved alert adds about menus (SPEC 7.2). Nothing when analysis did not
 * run or was skipped; the reason when sign-in or the usage limit stopped it.
 */
export function mealsSavedSummary(
  run: MealMenuRecognitionRun | null,
  total: number,
): string | undefined {
  if (!run || run.status === 'skipped' || run.status === 'not_consented')
    return undefined;
  if (run.stopReason === 'auth') return t('diet.menuResult.auth');
  if (run.stopReason === 'quota') return t('diet.menuResult.quota');
  const found = run.outcomes.filter(
    outcome => outcome.status === 'found',
  ).length;
  if (found === 0) return t('diet.menuSaved.none');
  if (found >= total) return t('diet.menuSaved.allFound');
  return t('diet.menuSaved.partial', { found, missing: total - found });
}

/**
 * Ends one analysis screen exactly once, also after it was already closed by `<` (then
 * `leave` is null). The meals are stored before analysis starts, so every path reloads the
 * 식단 screens and only decides what the person sees next:
 * - `detail`: the found count for the meal detail underneath, and how many photos were
 *   used when the work stopped on the way (the failure itself is stored on the meal);
 * - `saved`: the saved alert with the menu line, then the 식단 list;
 * - `settings`: straight back.
 */
export async function completeDietMenuAnalysis({
  request,
  run,
  session,
  leave,
}: {
  readonly request: DietMenuAnalysisRequest;
  readonly run: MealMenuRecognitionRun | null;
  readonly session: DietSession;
  readonly leave: (() => Promise<unknown>) | null;
}): Promise<void> {
  const active = session.getState().analysis;
  if (active !== request) {
    // A newer request owns the screen, but a saved batch still needs its acknowledgement.
    if (request.next === 'saved')
      await announceMealsSaved(request.mealIds.length, undefined);
    return;
  }
  if (request.next === 'settings') {
    session.update({ analysis: null });
    await leave?.();
    return;
  }
  if (request.next === 'detail') {
    const outcome = run?.outcomes.find(
      item =>
        item.mealId === request.mealIds[0] &&
        (item.status === 'found' ||
          (item.status === 'failed' && item.usedCount > 0)),
    );
    const found = outcome?.status === 'found' ? outcome : null;
    session.changed({
      analysis: null,
      menuResult: outcome
        ? {
            mealId: outcome.mealId,
            trigger: request.trigger,
            added: found?.added ?? 0,
            overflow: found?.overflow ?? 0,
            photoCount: outcome.photoCount,
            usedCount: outcome.usedCount,
          }
        : null,
    });
    await leave?.();
    return;
  }
  session.changed({ analysis: null });
  await announceMealsSaved(
    request.mealIds.length,
    mealsSavedSummary(run, request.mealIds.length),
  );
  if (session.getState().analysis) return;
  await leave?.();
  // The home stays mounted underneath, so it takes the notice once it is back on top.
  if (request.homeNotice) session.update({ homeNotice: request.homeNotice });
}
