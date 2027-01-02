import type { AlbumImportOperation } from './albumImportOperation';
import type { DietRepository } from './dietRepository';
import { dietErrorMessage, type AddPhotoSource } from './mealPhotoAdd';
import type { PreparedMealPhoto } from './mealRegistration';

/** Failures a retry cannot fix: the meal is gone, or the photo is already registered. */
const finalFailures = new Set([
  'MealNotFoundError',
  'MealPhotoAlreadyRegisteredError',
]);

/**
 * Adds new photos to an open meal (#3288). `addPhotos` keeps the files when a save fails, so
 * the person is asked to retry with the same photos, and they are discarded only when the
 * person gives up; launch reconciliation removes them if the app stops while the question is
 * open. Copies already relinked to a lost photo are owned and survive the discard. A failure a
 * retry cannot fix gives up at once. Throws the last error once the files are discarded.
 * Resolves the lost photos put back instead, which may belong to another meal (#3280).
 */
export async function addPhotosWithRetry(
  repository: DietRepository,
  mealId: string,
  photos: readonly PreparedMealPhoto[],
  source: AddPhotoSource,
  askToRetrySave: (message: string, source: AddPhotoSource) => Promise<boolean>,
  ready?: () => Promise<boolean>,
  operation?: AlbumImportOperation,
): ReturnType<DietRepository['addPhotos']> {
  for (;;) {
    if (ready && !(await ready())) {
      await repository.discardPhotos(
        photos.map(photo => photo.id),
        operation?.signal.aborted,
      );
      return [];
    }
    try {
      return await repository.addPhotos(
        mealId,
        photos,
        operation?.acceptPhotos,
      );
    } catch (error) {
      if (ready && !(await ready())) {
        await repository.discardPhotos(
          photos.map(photo => photo.id),
          operation?.signal.aborted,
        );
        return [];
      }
      const retryable = !finalFailures.has((error as Error | null)?.name ?? '');
      const retry =
        retryable &&
        (await askToRetrySave(dietErrorMessage(error), source).catch(
          () => false,
        ));
      if (retry) continue;
      await repository
        .discardPhotos(photos.map(photo => photo.id))
        .catch(() => undefined);
      throw error;
    }
  }
}
