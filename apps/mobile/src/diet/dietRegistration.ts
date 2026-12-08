import { t } from '../i18n';
import type { DietRepository } from './dietRepository';
import type { DietReview } from './dietSession';
import {
  dietErrorMessage,
  importFailureMessage,
  type AddPhotoOutcome,
} from './mealPhotoAdd';
import type { MealPhotoImportFailure } from './mealPhotoNative';
import { suggestMealDrafts, type MealDraft } from './mealRegistration';

/**
 * What the home screen does after "사진 추가" (SPEC 5.1): camera shots and a single album
 * photo are saved as one meal and its detail opens; two or more album photos go to the
 * registration review. Duplicates and failed files are reported, never silently dropped.
 */
export type RegistrationStep =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'notice';
      readonly message: string;
      /** Set when the photo belongs to a saved meal the person can open. */
      readonly existingMealId?: string;
    }
  | { readonly kind: 'review'; readonly review: DietReview }
  | {
      readonly kind: 'saved';
      readonly mealId: string;
      readonly notice?: string;
    };

/** Meal ids derive from their first photo's unique id, so retries cannot collide. */
export function mealIdsFor(drafts: readonly MealDraft[]): () => string {
  const ids = drafts.map(draft => `meal-${draft.photos[0]!.id}`);
  let next = 0;
  return () => ids[next++]!;
}

export function failureNotice(
  failures: readonly MealPhotoImportFailure[],
): string | undefined {
  if (failures.length === 0) return undefined;
  return failures.length === 1
    ? importFailureMessage(failures[0]!)
    : t('diet.review.failed', { count: failures.length });
}

export async function registerAddedPhotos(
  outcome: AddPhotoOutcome,
  repository: DietRepository,
  now: string,
): Promise<RegistrationStep> {
  if (outcome.kind === 'cancelled' || outcome.kind === 'camera_denied')
    return { kind: 'none' };
  if (outcome.kind === 'error')
    return { kind: 'notice', message: outcome.message };
  const { photos, failures, registered } = outcome;
  const failed = failureNotice(failures);
  const leftOut = [
    registered > 0 ? t('diet.review.registered', { count: registered }) : null,
    failed,
  ].filter(Boolean);
  if (photos.length === 0) {
    if (failed) return { kind: 'notice', message: failed };
    return registered > 0
      ? { kind: 'notice', message: t('diet.alreadyRegistered') }
      : { kind: 'none' };
  }
  if (outcome.source === 'album' && photos.length > 1)
    return {
      kind: 'review',
      review: { drafts: suggestMealDrafts(photos), registered, failures },
    };
  const drafts = [{ key: photos[0]!.id, photos }];
  try {
    const result = await repository.saveDrafts(drafts, mealIdsFor(drafts), now);
    if (result.status === 'already_registered')
      return {
        kind: 'notice',
        message: t('diet.alreadyRegistered'),
        existingMealId: result.mealId,
      };
    // Duplicates removed before saving are reported too, even when one photo is left.
    return {
      kind: 'saved',
      mealId: result.mealIds[0]!,
      notice: leftOut.length ? leftOut.join('\n') : undefined,
    };
  } catch (error) {
    // This flow has no retry, so the unsaved files go now (`saveDrafts` keeps them on failure).
    await repository
      .discardPhotos(photos.map(photo => photo.id))
      .catch(() => undefined);
    return { kind: 'notice', message: dietErrorMessage(error) };
  }
}
