import { discardCancelledOutcome } from './mealPhotoPreparation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import type { AlbumRetrySelection } from './albumRetrySelection';
import { albumFailureNotice, albumRetryActions } from './albumRetryNotice';
import { useAlbumRetryOwnership } from './useAlbumRetryOwnership';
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
import { useDietAddLock } from './useDietAddLock';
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
  detail: Pick<ReturnType<typeof useMealDetail>, 'setError' | 'write'> &
    Partial<Pick<ReturnType<typeof useMealDetail>, 'error'>>,
  actions: DietRouteActions,
  carried?: AlbumRetrySelection,
) {
  const add = useDietPhotoAdd(repository);
  const lock = useDietAddLock();
  const access = useDietJobAccess(actions);
  const album = useAlbumRetryOwnership(access);
  const [selection, setSelection] = useState(carried);
  const [, refresh] = useState(0);
  const current = useRef({ repository, mealId });
  current.current = { repository, mealId };
  const owned = useCallback(
    () =>
      current.current.repository === repository &&
      current.current.mealId === mealId,
    [repository, mealId],
  );
  const adopted = useRef(false);
  useEffect(() => {
    if (carried && !adopted.current) {
      adopted.current = true;
      album.adopt(carried, owned, () => setSelection(undefined));
    }
  }, [album, carried, owned]);
  const addPhotos = (retryIds?: readonly string[], origin?: string) =>
    lock.run(async (_, operation) => {
      if (!mealId || (retryIds && !selection)) return;
      const { signal } = operation;
      operation.focusOrigin(origin, () => access.isOwned(owned));
      operation.show(true);
      if (!(await access.ready(signal, owned))) return;
      // The detail may finish admitted storage while inactive; only a real
      // ownership exit retires its prepared originals.
      const ready = async () => !signal.aborted && access.isOwned(owned);
      const outcome = await add.run(
        operation,
        ready,
        (task, settled) => access.run(signal, task, settled),
        retryIds && selection ? { selection, ids: retryIds } : undefined,
      );
      if (signal.aborted)
        return discardCancelledOutcome(repository, outcome, !retryIds);
      if (outcome.kind === 'cancelled' || outcome.kind === 'camera_denied')
        return;
      const accept = () => {
        if (signal.aborted) return false;
        operation.show(false);
        if (!retryIds) {
          album.clear();
          setSelection(undefined);
        }
        detail.setError(null);
        if (retryIds) refresh(value => value + 1);
        if (outcome.albumRetry) {
          album.adopt(outcome.albumRetry, owned, () => setSelection(undefined));
          setSelection(outcome.albumRetry);
        }
        return true;
      };
      if (outcome.kind === 'error') {
        if (accept()) detail.setError(outcome.message);
        return;
      }
      if (!(await ready())) {
        if (!retryIds || !signal.aborted) outcome.albumRetry?.release();
        await repository
          .discardPhotos(
            outcome.photos.map(photo => photo.id),
            signal.aborted,
          )
          .catch(() => undefined);
        return;
      }
      const notices = [
        outcome.registered > 0
          ? t('diet.review.registered', { count: outcome.registered })
          : null,
        outcome.albumRetry
          ? null
          : failureNotice(outcome.failures, outcome.failedPositions),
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
          ready,
          operation,
        );
        relinked.elsewhere = restored.find(p => p.mealId !== mealId)?.mealId;
      };
      if (photos.length > 0 && !(await detail.write(save))) {
        if (!signal.aborted && outcome.albumRetry) {
          album.adopt(outcome.albumRetry, owned, () => setSelection(undefined));
          setSelection(outcome.albumRetry);
        }
        return;
      }
      if (signal.aborted) {
        if (access.isOwned(owned) && detail.error !== undefined)
          detail.setError(detail.error);
        if (!retryIds) outcome.albumRetry?.release();
        return;
      }
      if (!accept()) return;
      // A lost photo of another meal went back there: say so and link it as the home does (#3280).
      const { elsewhere } = relinked;
      const existing = elsewhere ? alreadyRegisteredNotice(elsewhere) : null;
      // Stamping put off by a full device joins the same notice; a later edit clears it.
      const deferred = photos.length ? takeStampNotice(repository) : null;
      const shown = joinNotices(existing?.message, ...notices, deferred);
      if (shown) detail.setError({ ...existing, message: shown });
      announceStampNotice(deferred);
    });
  const retryActions = albumRetryActions(
    selection,
    (ids, origin) => {
      addPhotos(ids, origin).catch(() => undefined);
    },
    add.busy || lock.saving,
  );
  const retryMessage = albumFailureNotice(selection);
  return {
    busy: add.busy || lock.saving,
    operationId: lock.operationId,
    cancel: lock.cancel,
    addPhotos: () => addPhotos(undefined, 'diet-meal-add-photo'),
    retryActions,
    retryMessage,
  };
}
