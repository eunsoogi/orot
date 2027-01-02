import { discardCancelledOutcome } from './mealPhotoPreparation';
import { useRef, type Dispatch, type SetStateAction } from 'react';
import { t } from '../i18n';
import type { AlbumRetrySelection } from './albumRetrySelection';
import {
  continueHomeAlbumRetry,
  settleCancelledHomeRetry,
} from './albumRetryHome';
import { albumFailureNotice, albumRetryActions } from './albumRetryNotice';
import { useAlbumRetryOwnership } from './useAlbumRetryOwnership';
import type { DietNoticeContent } from './DietNotice';
import type { DietRepository } from './dietRepository';
import { useDietMenuAnalysis } from './dietMenuAnalysisPorts';
import {
  checkThroughInterruptions,
  openSavedMeal,
} from './dietMenuAnalysisStart';
import { askToRetrySave } from './dietPrompts';
import { registerAddedPhotos } from './dietRegistration';
import { openDietReview } from './dietReviewOpening';
import type { DietRouteActions } from './dietRouteActions';
import type { DietReview, DietSession } from './dietSession';
import { useDietAddLock } from './useDietAddLock';
import { useDietJobAccess } from './useDietJobAccess';
import { useUnopenedDietReview } from './useUnopenedDietReview';
import { useDietPhotoAdd } from './useDietPhotoAdd';

/** The Diet root owns the same add, save and detail navigation for all of its entry points. */
export function useDietHomeAdd({
  repository,
  session,
  actions,
  setNotice,
  visitCurrent,
  repositoryCurrent,
}: {
  readonly repository: DietRepository;
  readonly session: DietSession;
  readonly actions: DietRouteActions;
  /** The pressed render's stay on this tab and date; it ignores the app phase. */
  readonly visitCurrent?: () => boolean;
  readonly repositoryCurrent?: () => boolean;
  readonly setNotice: Dispatch<SetStateAction<DietNoticeContent | null>>;
}) {
  const add = useDietPhotoAdd(repository);
  const ports = useDietMenuAnalysis();
  const lock = useDietAddLock();
  const access = useDietJobAccess(actions);
  const album = useAlbumRetryOwnership(access);
  const latestActions = useRef(actions);
  latestActions.current = actions;
  const albumNotice = useRef<DietNoticeContent | null>(null);
  const savedTarget = useRef<{
    selection: AlbumRetrySelection;
    mealId: string;
  } | null>(null);
  const currentRepository = useRef(repository);
  currentRepository.current = repository;

  /** Only lost data needs a word; leaving the screen is the person's own choice. */
  function tellIfUnusable(userCancelled = false) {
    if (!userCancelled && access.dataRevoked())
      session.update({ homeNotice: t('diet.day.photosUnusable') });
  }

  const { unopened, hold, release, discardReview } = useUnopenedDietReview({
    session,
    access,
    lock,
    setNotice,
    transfer: selection => album.transfer(selection),
    onRetry: (selection, ids, origin) => {
      startAdd({ selection, ids }, origin).catch(() => undefined);
    },
    tellIfUnusable,
    repository,
  });

  const startAdd = (
    retry?: {
      selection: AlbumRetrySelection;
      ids: readonly string[];
    },
    origin?: string,
  ): Promise<void> =>
    lock.run(async (isMounted, operation) => {
      const { signal } = operation;
      operation.show(true);
      const date = session.getState().date;
      const owned = () =>
        isMounted() &&
        session.getState().date === date &&
        currentRepository.current === repository &&
        (visitCurrent?.() ?? true);
      operation.focusOrigin(origin, () => access.isOwned(owned));
      const ready = () => access.ready(signal, owned);
      const previous = unopened.current;
      const retryHeld =
        retry && previous?.review.albumRetry === retry.selection
          ? previous
          : null;
      const beforeRetry = albumFailureNotice(retry?.selection);
      const outcome = await add.run(
        operation,
        ready,
        (task, settled) => access.run(signal, task, settled),
        retry,
      );
      const updateHeld = (updated: DietReview) => {
        if (!retryHeld || unopened.current !== retryHeld) return false;
        release(retryHeld);
        hold(updated, owned);
        return true;
      };
      if (retry)
        settleCancelledHomeRetry({
          operation,
          selection: retry.selection,
          before: beforeRetry,
          current: () => access.isOwned(owned),
          held: retryHeld,
          updateHeld,
          notice: albumNotice,
          report: setNotice,
          retry: (ids, retryOrigin) =>
            startAdd({ selection: retry.selection, ids }, retryOrigin).catch(
              () => undefined,
            ),
        });
      if (signal.aborted) {
        tellIfUnusable(operation.cancelledByUser);
        return discardCancelledOutcome(repository, outcome, !retry);
      }
      if (outcome.kind === 'cancelled' || outcome.kind === 'camera_denied')
        return tellIfUnusable();
      const selection = outcome.albumRetry ?? retry?.selection;
      const accept = async () => {
        if (signal.aborted) return false;
        // Only the completed next add replaces the old stage. Explicit cancellation
        // never releases another operation's review or retained picker controls.
        operation.show(false);
        if (!retry) {
          album.clear();
          savedTarget.current = null;
        }
        if (previous && !retryHeld) {
          release(previous);
          await discardReview(previous.review);
        }
        setNotice(null);
        album.adopt(selection, owned, () => {
          setNotice(shown => (shown === albumNotice.current ? null : shown));
        });
        return true;
      };
      const retryActions = albumRetryActions(selection, (ids, retryOrigin) => {
        if (selection)
          startAdd({ selection, ids }, retryOrigin).catch(() => undefined);
      });
      const showRetryNotice = (message: string) => {
        albumNotice.current = { message, retryActions };
        setNotice(albumNotice.current);
      };
      if (
        await continueHomeAlbumRetry({
          held: retryHeld,
          saved:
            retry && savedTarget.current?.selection === retry.selection
              ? savedTarget.current
              : null,
          outcome,
          repository,
          ready,
          operation,
          selection,
          updateHeld,
          reportHeld: message =>
            retryHeld && setNotice({ ...retryHeld.notice, message }),
          changed: () => session.changed(),
          showRetryNotice,
          clearNotice: () => setNotice(null),
        })
      )
        return;
      if (previous && (outcome.kind !== 'prepared' || !outcome.photos.length)) {
        if (!retry) selection?.release();
        return;
      }
      const step = await registerAddedPhotos(
        outcome,
        repository,
        new Date().toISOString(),
        askToRetrySave,
        ready,
        operation,
      );
      if (!(await ready())) {
        if (!retry) selection?.release();
        if (step.kind === 'saved' && repositoryCurrent?.() === true)
          session.changed();
        if (step.kind === 'review')
          await discardReview(step.review, signal.aborted);
        tellIfUnusable(operation.cancelledByUser);
        return;
      }
      if (!(await accept())) return tellIfUnusable(operation.cancelledByUser);
      if (step.kind === 'none') {
        const failed = albumFailureNotice(selection);
        if (failed && owned()) showRetryNotice(failed);
        return tellIfUnusable();
      }
      switch (step.kind) {
        case 'notice':
          albumNotice.current = { ...step, retryActions };
          setNotice(albumNotice.current);
          return;
        case 'review':
          if (openDietReview(session, latestActions.current, step.review))
            album.transfer(selection);
          else hold(step.review, owned);
          return;
        case 'saved':
          const opened = await openSavedMeal({
            ports: checkThroughInterruptions(ports, access, signal),
            session,
            actions: {
              ...actions,
              push: name => latestActions.current.push(name),
            },
            isMounted: ready,
            mealId: step.mealId,
            notice: step.notice ?? null,
            albumRetry: selection,
          });
          if (opened) album.transfer(selection);
          else if (retryActions && selection) {
            savedTarget.current = { selection, mealId: step.mealId };
            const failed = albumFailureNotice(selection);
            showRetryNotice([step.notice, failed].filter(Boolean).join('\n'));
          }
          return;
      }
    });
  return {
    busy: add.busy || lock.saving,
    startAdd: (origin?: string) => startAdd(undefined, origin),
    operationId: lock.operationId,
    cancel: lock.cancel,
  };
}
