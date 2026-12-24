import { t } from '../i18n';
import { askToRetrySave } from './dietPrompts';
import { alreadyRegisteredNotice, failureNotice } from './dietRegistration';
import type { DietRepository } from './dietRepository';
import type { DietRouteActions } from './dietRouteActions';
import { addPhotosWithRetry } from './mealDetailPhotoSave';
import {
  announceStampNotice,
  joinNotices,
  takeStampNotice,
} from './mealStampNotice';
import { useDietJobAccess } from './useDietJobAccess';
import { useDietPhotoAdd } from './useDietPhotoAdd';
import type { useMealDetail } from './useMealDetail';

/**
 * "사진 추가" on 식사 상세: prepares the photos, saves them to this meal with a retry, and
 * shows what happened in the detail notice. `busy` covers picking and processing.
 */
export function useMealDetailPhotoAdd(
  repository: DietRepository,
  mealId: string | null,
  detail: Pick<ReturnType<typeof useMealDetail>, 'setError' | 'write'>,
  actions: DietRouteActions,
) {
  const add = useDietPhotoAdd(repository);
  const access = useDietJobAccess(actions);
  const addPhotos = async () => {
    if (!mealId) return;
    detail.setError(null);
    const outcome = await add.run(undefined, (task, settled) =>
      access.run(new AbortController().signal, task, settled),
    );
    if (outcome.kind === 'error') detail.setError(outcome.message);
    if (outcome.kind !== 'prepared') return;
    const notices = [
      outcome.registered > 0
        ? t('diet.review.registered', { count: outcome.registered })
        : null,
      failureNotice(outcome.failures, outcome.failedPositions),
    ];
    // A failed save asks to retry the same photos; giving up keeps its own message rather
    // than the left-out notice (#3288).
    const { photos, source } = outcome;
    const relinked: { elsewhere?: string } = {};
    const save = async () => {
      const restored = await addPhotosWithRetry(
        repository,
        mealId,
        photos,
        source,
        askToRetrySave,
      );
      relinked.elsewhere = restored.find(p => p.mealId !== mealId)?.mealId;
    };
    if (photos.length > 0 && !(await detail.write(save))) return;
    // A lost photo of another meal went back there: say so and link it as the home does (#3280).
    const { elsewhere } = relinked;
    const existing = elsewhere ? alreadyRegisteredNotice(elsewhere) : null;
    // Stamping put off by a full device joins the same notice; a later edit clears it.
    const deferred = photos.length ? takeStampNotice(repository) : null;
    const shown = joinNotices(existing?.message, ...notices, deferred);
    if (shown) detail.setError({ ...existing, message: shown });
    announceStampNotice(deferred);
  };
  return { busy: add.busy, addPhotos };
}
