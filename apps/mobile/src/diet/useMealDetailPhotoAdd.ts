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
  detail: Pick<ReturnType<typeof useMealDetail>, 'setError' | 'write'>,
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
  const addPhotos = (retryIds?: readonly string[]) =>
    lock.run(async () => {
      if (!mealId || (retryIds && !selection)) return;
      if (!retryIds) {
        album.clear();
        setSelection(undefined);
      }
      detail.setError(null);
      const { signal } = new AbortController();
      if (retryIds && !(await access.ready(signal, owned))) return;
      // The detail may finish admitted storage while inactive; only a real
      // ownership exit retires its prepared originals.
      const ready = async () => access.isOwned(owned);
      const outcome = await add.run(
        ready,
        (task, settled) => access.run(signal, task, settled),
        retryIds && selection ? { selection, ids: retryIds } : undefined,
      );
      if (retryIds) refresh(value => value + 1);
      if (outcome.kind === 'error') detail.setError(outcome.message);
      if (
        (outcome.kind === 'prepared' || outcome.kind === 'error') &&
        outcome.albumRetry
      ) {
        album.adopt(outcome.albumRetry, owned, () => setSelection(undefined));
        setSelection(outcome.albumRetry);
      }
      if (outcome.kind !== 'prepared') return;
      if (!(await ready())) {
        outcome.albumRetry?.release();
        await repository
          .discardPhotos(outcome.photos.map(photo => photo.id))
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
    });
  const retryActions = albumRetryActions(
    selection,
    ids => {
      addPhotos(ids).catch(() => undefined);
    },
    add.busy || lock.saving,
  );
  const retryMessage = albumFailureNotice(selection);
  return {
    busy: add.busy || lock.saving,
    addPhotos: () => addPhotos(),
    retryActions,
    retryMessage,
  };
}
