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
}: {
  repository: DietRepository;
  photos: readonly PreparedMealPhoto[];
  current: () => readonly MealDraft[];
  manuallyEdited: () => boolean;
  ready: () => Promise<boolean>;
}) {
  if (!photos.length) return { drafts: current(), registered: 0 };
  try {
    const checked = await repository.withoutRegistered(photos);
    const priorHashes = new Set(
      current().flatMap(draft => draft.photos.map(photo => photo.contentHash)),
    );
    const additions = checked.photos.filter(
      photo => !priorHashes.has(photo.contentHash),
    );
    await repository.discardPhotos(
      checked.photos
        .filter(photo => priorHashes.has(photo.contentHash))
        .map(photo => photo.id),
    );
    if (!(await ready())) {
      await repository.discardPhotos(additions.map(photo => photo.id));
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
      .discardPhotos(photos.map(photo => photo.id))
      .catch(() => undefined);
    throw error;
  }
}
