import { t } from '../i18n';
import { announceMealsSaved } from './dietPrompts';
import type {
  DietMenuAnalysisRequest,
  DietMenuResult,
  DietSession,
} from './dietSession';
import type {
  MealMenuRecognitionOutcome,
  MealMenuRecognitionRun,
} from './mealMenuRecognition';

/** Some photos of the meal were used before its analysis stopped. */
const stoppedOnTheWay = (outcome: MealMenuRecognitionOutcome) =>
  outcome.usedCount > 0 && outcome.usedCount < outcome.photoCount;

function detailResult(
  outcome: MealMenuRecognitionOutcome,
  trigger: DietMenuResult['trigger'],
): DietMenuResult {
  const found = outcome.status === 'found' ? outcome : null;
  return {
    mealId: outcome.mealId,
    trigger,
    added: found?.added ?? 0,
    overflow: found?.overflow ?? 0,
    photoCount: outcome.photoCount,
    usedCount: outcome.usedCount,
  };
}

/**
 * What the saved alert adds about menus (SPEC 7.2): the reason when sign-in or the usage
 * limit stopped the analysis, else how many meals got a menu. When a meal stopped on the
 * way, the photos used of all saved photos follow, so a part never reads as everything.
 * Nothing else is said when analysis did not run or was skipped.
 */
export function mealsSavedSummary(
  run: MealMenuRecognitionRun | null,
  total: number,
  photoTotal?: number | null,
): string | undefined {
  if (!run) return undefined;
  const sum = (count: (outcome: MealMenuRecognitionOutcome) => number) =>
    run.outcomes.reduce((all, outcome) => all + count(outcome), 0);
  const photos = run.outcomes.some(stoppedOnTheWay)
    ? t('diet.menuResult.usedPhotos', {
        count: photoTotal ?? sum(outcome => outcome.photoCount),
        used: sum(outcome => outcome.usedCount),
      })
    : undefined;
  if (run.status === 'skipped' || run.status === 'not_consented') return photos;
  const reason =
    run.stopReason === 'auth'
      ? t('diet.menuResult.auth')
      : run.stopReason === 'quota'
        ? t('diet.menuResult.quota')
        : undefined;
  // The same order as on the meal detail: what was found, the photos used, the reason.
  const lines = reason ? [photos, reason] : [menusFound(run, total), photos];
  return lines.filter(Boolean).join('\n');
}

function menusFound(run: MealMenuRecognitionRun, total: number) {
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
 * - `saved`: the saved alert with the menu lines, then the 식단 list; a meal that stopped
 *   on the way keeps its photo numbers for its own detail;
 * - `settings`: straight back.
 */
export async function completeDietMenuAnalysis({
  request,
  run,
  photoTotal,
  session,
  leave,
}: {
  readonly request: DietMenuAnalysisRequest;
  readonly run: MealMenuRecognitionRun | null;
  /** All photos of the request, when known; meals never reached are not in `run`. */
  readonly photoTotal?: number | null;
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
  const earlierResults = session
    .getState()
    .savedMenuResults.filter(item => !request.mealIds.includes(item.mealId));
  if (request.next === 'detail') {
    const outcome = run?.outcomes.find(
      item =>
        item.mealId === request.mealIds[0] &&
        (item.status === 'found' ||
          (item.status === 'failed' && item.usedCount > 0)),
    );
    session.changed({
      analysis: null,
      menuResult: outcome ? detailResult(outcome, request.trigger) : null,
      savedMenuResults: earlierResults,
    });
    await leave?.();
    return;
  }
  session.changed({
    analysis: null,
    savedMenuResults: [
      ...earlierResults,
      ...(run?.outcomes ?? [])
        .filter(stoppedOnTheWay)
        .map(outcome => detailResult(outcome, request.trigger)),
    ],
  });
  await announceMealsSaved(
    request.mealIds.length,
    mealsSavedSummary(run, request.mealIds.length, photoTotal),
  );
  if (session.getState().analysis) return;
  await leave?.();
  // The home stays mounted underneath, so it takes the notice once it is back on top.
  if (request.homeNotice) session.update({ homeNotice: request.homeNotice });
}
