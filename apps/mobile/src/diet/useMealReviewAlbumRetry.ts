import { discardCancelledOutcome } from './mealPhotoPreparation';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { t } from '../i18n';
import type { AlbumRetrySelection } from './albumRetrySelection';
import { albumFailureNotice, albumRetryActions } from './albumRetryNotice';
import type { DietNoticeContent } from './DietNotice';
import type { DietRepository } from './dietRepository';
import { dietErrorMessage } from './mealPhotoAdd';
import { useDietAddLock } from './useDietAddLock';
import { appendAlbumRetryDrafts } from './albumRetryDrafts';
import { useAlbumRetryOwnership } from './useAlbumRetryOwnership';
import type { DietJobAccess } from './useDietJobAccess';
import { useDietPhotoAdd } from './useDietPhotoAdd';
import type { useMealReviewDrafts } from './useMealReviewDrafts';

export function useMealReviewAlbumRetry(
  selection: AlbumRetrySelection | undefined,
  repository: DietRepository,
  access: DietJobAccess,
  drafts: Pick<
    ReturnType<typeof useMealReviewDrafts>,
    'current' | 'manuallyEdited' | 'replace'
  >,
  canEdit: () => boolean,
  retrying: RefObject<boolean>,
  report: (notice: DietNoticeContent) => void,
) {
  const album = useAlbumRetryOwnership(access);
  const add = useDietPhotoAdd(repository);
  const lock = useDietAddLock();
  const adopted = useRef(false);
  const [, refresh] = useState(0);
  const currentRepository = useRef(repository);
  currentRepository.current = repository;
  const owned = useCallback(
    () => currentRepository.current === repository,
    [repository],
  );
  const update = useCallback(() => refresh(value => value + 1), []);
  useEffect(() => {
    if (selection && !adopted.current) {
      adopted.current = true;
      album.adopt(selection, owned, update);
    }
  }, [album, selection, owned, update]);

  const retry = (ids: readonly string[], origin: string) =>
    lock.run(async (_, operation) => {
      if (!selection || !canEdit()) return;
      retrying.current = true;
      try {
        const { signal } = operation;
        operation.focusOrigin(origin, () => access.isOwned(owned));
        operation.show(true);
        const ready = () => access.ready(signal, owned);
        const result = await add.run(
          operation,
          ready,
          (task, settled) => access.run(signal, task, settled),
          { selection, ids },
        );
        update();
        if (signal.aborted)
          return discardCancelledOutcome(repository, result, false);
        if (result.kind === 'error')
          report({ message: result.message, tone: 'danger' });
        if (result.kind !== 'prepared' || !result.photos.length) return;
        try {
          const appended = await appendAlbumRetryDrafts({
            repository,
            photos: result.photos,
            current: () => drafts.current.current,
            manuallyEdited: () => drafts.manuallyEdited.current,
            ready,
            operation,
          });
          if (!appended) return;
          if (signal.aborted) {
            await repository.discardPhotos(
              result.photos.map(photo => photo.id),
              true,
            );
            return;
          }
          operation.show(false);
          const registered = appended.registered + result.registered;
          if (registered)
            report({
              message: t('diet.review.registered', { count: registered }),
            });
          drafts.replace(appended.drafts);
          operation.acceptPhotos(result.photos.map(photo => photo.id));
        } catch (error) {
          if (!signal.aborted)
            report({ message: dietErrorMessage(error), tone: 'danger' });
        }
      } finally {
        retrying.current = false;
      }
    });

  return {
    busy: add.busy || lock.saving,
    operationId: lock.operationId,
    cancel: lock.cancel,
    release: () => album.clear(selection),
    notice: albumFailureNotice(selection),
    actions: albumRetryActions(
      selection,
      (ids, origin) => {
        retry(ids, origin).catch(() => undefined);
      },
      add.busy || lock.saving,
    ),
  };
}
