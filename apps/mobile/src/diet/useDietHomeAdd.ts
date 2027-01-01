import { useRef, type Dispatch, type SetStateAction } from 'react';
import { t } from '../i18n';
import type { AlbumRetrySelection } from './albumRetrySelection';
import { retryHeldAlbumReview, retrySavedAlbumMeal } from './albumRetryHome';
import { dietErrorMessage } from './mealPhotoErrors';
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
  // Saving, with its retry question, outlasts `add.busy`; adding and leaving wait for it.
  const lock = useDietAddLock();
  // A prompt, an app switch or a lock retires the push of the pressed render.
  // The add waits for them to end and then uses the current render's push.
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

  const discardReview = (review: DietReview) =>
    repository
      .discardPhotos(
        review.drafts.flatMap(draft => draft.photos.map(photo => photo.id)),
      )
      .catch(() => undefined);

  /** Only lost data needs a word; leaving the screen is the person's own choice. */
  function tellIfUnusable() {
    if (access.dataRevoked())
      session.update({ homeNotice: t('diet.day.photosUnusable') });
  }

  const { unopened, hold, release } = useUnopenedDietReview({
    session,
    access,
    lock,
    setNotice,
    transfer: selection => album.transfer(selection),
    onRetry: (selection, ids) => {
      startAdd({ selection, ids }).catch(() => undefined);
    },
    tellIfUnusable,
    discardReview,
  });

  const startAdd = (retry?: {
    selection: AlbumRetrySelection;
    ids: readonly string[];
  }): Promise<void> =>
    lock.run(async isMounted => {
      const { signal } = new AbortController();
      const date = session.getState().date;
      const owned = () =>
        isMounted() &&
        session.getState().date === date &&
        currentRepository.current === repository &&
        (visitCurrent?.() ?? true);
      const ready = () => access.ready(signal, owned);
      if (!retry) {
        album.clear();
        savedTarget.current = null;
      }
      const previous = unopened.current;
      const retryHeld =
        retry && previous?.review.albumRetry === retry.selection
          ? previous
          : null;
      if (previous && !retryHeld) {
        release(previous);
        await discardReview(previous.review);
      }
      setNotice(null);
      const outcome = await add.run(
        ready,
        (task, settled) => access.run(signal, task, settled),
        retry,
      );
      const selection =
        outcome.kind === 'prepared' || outcome.kind === 'error'
          ? (outcome.albumRetry ?? retry?.selection)
          : retry?.selection;
      album.adopt(selection, owned, () => {
        setNotice(shown => (shown === albumNotice.current ? null : shown));
      });
      const retryActions = albumRetryActions(selection, ids => {
        if (selection) startAdd({ selection, ids }).catch(() => undefined);
      });
      const showRetryNotice = (message: string) => {
        albumNotice.current = { message, retryActions };
        setNotice(albumNotice.current);
      };
      if (retryHeld) {
        try {
          const updated = await retryHeldAlbumReview(
            retryHeld.review,
            outcome,
            repository,
            ready,
          );
          if (updated && unopened.current === retryHeld) {
            release(retryHeld);
            hold(updated, owned);
          }
        } catch (error) {
          setNotice({ ...retryHeld.notice, message: dietErrorMessage(error) });
        }
        return;
      }
      const saved = savedTarget.current;
      if (retry && saved?.selection === retry.selection) {
        try {
          if (
            await retrySavedAlbumMeal(saved.mealId, outcome, repository, ready)
          )
            session.changed();
          const failed = albumFailureNotice(selection);
          if (failed) showRetryNotice(failed);
        } catch (error) {
          showRetryNotice(dietErrorMessage(error));
        }
        return;
      }
      const step = await registerAddedPhotos(
        outcome,
        repository,
        new Date().toISOString(),
        askToRetrySave,
        ready,
      );
      if (step.kind === 'none') {
        const failed = albumFailureNotice(selection);
        if (failed && owned()) showRetryNotice(failed);
        return tellIfUnusable();
      }
      if (ready && !(await ready())) {
        if (step.kind === 'saved' && repositoryCurrent?.() === true)
          session.changed();
        // A late reviewer owns only these newly prepared candidates, never
        // the files of an already saved (or restorable) meal.
        if (step.kind === 'review') {
          await discardReview(step.review);
          tellIfUnusable();
        }
        return;
      }
      if (!isMounted()) {
        if (step.kind === 'saved') session.changed();
        return;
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
            isMounted: ready ?? isMounted,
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
  return { busy: add.busy || lock.saving, startAdd: () => startAdd() };
}
