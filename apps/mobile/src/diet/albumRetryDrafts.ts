import type { AlbumImportOperation } from './albumImportOperation';
import type { DietRepository } from './dietRepository';
import {
  suggestMealDrafts,
  type MealDraft,
  type PreparedMealPhoto,
} from './mealRegistration';

/** Deduplicate recovered originals against both the saved meals and the existing review.
 * Only unowned copies may be discarded; manual review groupings stay intact. */
export async function appendAlbumRetryDrafts({
  repository,
  photos,
  current,
  manuallyEdited,
  ready,
  operation,
}: {
  repository: DietRepository;
  photos: readonly PreparedMealPhoto[];
  current: () => readonly MealDraft[];
  manuallyEdited: () => boolean;
  ready: () => Promise<boolean>;
  operation?: AlbumImportOperation;
}) {
  if (!photos.length) return { drafts: current(), registered: 0 };
  try {
    if (!(await ready())) {
      await repository.discardPhotos(
        photos.map(photo => photo.id),
        operation?.signal.aborted,
      );
      return null;
    }
    const checked = await repository.withoutRegistered(
      photos,
      operation?.acceptPhotos,
    );
    const priorHashes = new Set(
      current().flatMap(draft => draft.photos.map(photo => photo.contentHash)),
    );
    const additions = checked.photos.filter(
      photo => !priorHashes.has(photo.contentHash),
    );
    const duplicates = checked.photos
      .filter(photo => priorHashes.has(photo.contentHash))
      .map(photo => photo.id);
    operation?.acceptPhotos(duplicates);
    await repository.discardPhotos(duplicates);
    if (!(await ready())) {
      await repository.discardPhotos(
        additions.map(photo => photo.id),
        operation?.signal.aborted,
      );
      return null;
    }
    const prior = current();
    return {
      registered: checked.registered,
      drafts: !additions.length
        ? prior
        : manuallyEdited()
          ? [...prior, ...suggestMealDrafts(additions)]
          : suggestMealDrafts([
              ...prior.flatMap(draft => draft.photos),
              ...additions,
            ]),
    };
  } catch (error) {
    await repository
      .discardPhotos(
        photos.map(photo => photo.id),
        operation?.signal.aborted,
      )
      .catch(() => undefined);
    throw error;
  }
}
