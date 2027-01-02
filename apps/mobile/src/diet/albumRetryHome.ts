import type { AlbumImportOperation } from './albumImportOperation';
import type { AlbumRetrySelection } from './albumRetrySelection';
import type { UnopenedDietReview } from './useUnopenedDietReview';
import {
  albumFailureNotice,
  refreshAlbumRetryNotice,
} from './albumRetryNotice';
import type { DietNoticeContent } from './DietNotice';
import { dietErrorMessage } from './mealPhotoErrors';
import { addPhotosWithRetry } from './mealDetailPhotoSave';
import { askToRetrySave } from './dietPrompts';
import type { DietRepository } from './dietRepository';
import type { DietReview } from './dietSession';
import type { AddPhotoOutcome } from './mealPhotoAdd';
import { appendAlbumRetryDrafts } from './albumRetryDrafts';

/** If the review push was refused, the Home still owns both the old drafts and failed originals. */
export async function retryHeldAlbumReview(
  review: DietReview,
  outcome: AddPhotoOutcome,
  repository: DietRepository,
  ready: () => Promise<boolean>,
  operation?: AlbumImportOperation,
): Promise<DietReview | null> {
  if (outcome.kind !== 'prepared') return review;
  const result = await appendAlbumRetryDrafts({
    repository,
    photos: outcome.photos,
    current: () => review.drafts,
    manuallyEdited: () => false,
    ready,
    operation,
  });
  if (!result) return null;
  return {
    ...review,
    drafts: result.drafts,
    registered: review.registered + outcome.registered + result.registered,
    failures: outcome.failures,
    failedPositions: outcome.failedPositions,
  };
}

/** A refused direct-detail push does not turn a recovered photo into a different meal. */
export async function retrySavedAlbumMeal(
  mealId: string,
  outcome: AddPhotoOutcome,
  repository: DietRepository,
  ready: () => Promise<boolean>,
  operation?: AlbumImportOperation,
) {
  if (outcome.kind !== 'prepared' || !outcome.photos.length) return false;
  if (!(await ready())) {
    await repository
      .discardPhotos(
        outcome.photos.map(photo => photo.id),
        operation?.signal.aborted,
      )
      .catch(() => undefined);
    return false;
  }
  await addPhotosWithRetry(
    repository,
    mealId,
    outcome.photos,
    outcome.source,
    askToRetrySave,
    ready,
    operation,
  );
  return true;
}

/** A retry belongs to its prior review or saved meal; cancellation leaves that stage untouched. */
export async function continueHomeAlbumRetry({
  held,
  saved,
  outcome,
  repository,
  ready,
  operation,
  selection,
  updateHeld,
  reportHeld,
  changed,
  showRetryNotice,
  clearNotice,
}: {
  held: UnopenedDietReview | null;
  saved: { mealId: string } | null;
  outcome: AddPhotoOutcome;
  repository: DietRepository;
  ready: () => Promise<boolean>;
  operation: AlbumImportOperation;
  selection: AlbumRetrySelection | undefined;
  updateHeld: (review: DietReview) => boolean;
  reportHeld: (message: string) => void;
  changed: () => void;
  showRetryNotice: (message: string) => void;
  clearNotice: () => void;
}) {
  const { signal } = operation;
  if (held) {
    try {
      const updated = await retryHeldAlbumReview(
        held.review,
        outcome,
        repository,
        ready,
        operation,
      );
      if (
        !signal.aborted &&
        updated &&
        updateHeld(updated) &&
        outcome.kind === 'prepared'
      )
        operation.acceptPhotos(outcome.photos.map(photo => photo.id));
    } catch (error) {
      if (!signal.aborted) reportHeld(dietErrorMessage(error));
    }
    return true;
  }
  if (saved) {
    try {
      if (
        await retrySavedAlbumMeal(
          saved.mealId,
          outcome,
          repository,
          ready,
          operation,
        )
      )
        changed();
      if (signal.aborted) return true;
      const failed = albumFailureNotice(selection);
      if (failed) showRetryNotice(failed);
      else clearNotice();
    } catch (error) {
      if (!signal.aborted) showRetryNotice(dietErrorMessage(error));
    }
    return true;
  }
  return false;
}

/** Reconcile only the completed retry handles after a cancellation's admitted write settles. */
export function settleCancelledHomeRetry({
  operation,
  selection,
  before,
  current,
  held,
  updateHeld,
  notice,
  report,
  retry,
}: {
  operation: AlbumImportOperation;
  selection: AlbumRetrySelection;
  before: string | undefined;
  current: () => boolean;
  held: UnopenedDietReview | null;
  updateHeld: (review: DietReview) => boolean;
  notice: { current: DietNoticeContent | null };
  report: (notice: DietNoticeContent | null) => void;
  retry: (ids: readonly string[], origin: string) => void;
}) {
  operation.settle(cancelled => {
    if (!cancelled || !current() || before === albumFailureNotice(selection))
      return;
    if (held && updateHeld(held.review)) return;
    if (!notice.current) return;
    const updated = refreshAlbumRetryNotice(
      notice.current,
      before,
      selection,
      retry,
    );
    notice.current = updated;
    report(updated);
  });
}
