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
): Promise<DietReview | null> {
  if (outcome.kind !== 'prepared') return review;
  const result = await appendAlbumRetryDrafts({
    repository,
    photos: outcome.photos,
    current: () => review.drafts,
    manuallyEdited: () => false,
    ready,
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
) {
  if (outcome.kind !== 'prepared' || !outcome.photos.length) return false;
  if (!(await ready())) {
    await repository
      .discardPhotos(outcome.photos.map(photo => photo.id))
      .catch(() => undefined);
    return false;
  }
  await addPhotosWithRetry(
    repository,
    mealId,
    outcome.photos,
    outcome.source,
    askToRetrySave,
  );
  return true;
}
