import type { AlbumImportOperation } from './albumImportOperation';
import { t } from '../i18n';
import type { DietRepository } from './dietRepository';
import type { DietReview } from './dietSession';
import {
  dietErrorMessage,
  importFailureMessage,
  type AddPhotoOutcome,
  type AddPhotoSource,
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

/** "이미 등록한 사진이에요" with "등록한 식사 보기", for the home and the meal detail (#3280). */
export function alreadyRegisteredNotice(mealId: string) {
  return { message: t('diet.alreadyRegistered'), existingMealId: mealId };
}

/** Meal ids derive from their first photo's unique id, so retries cannot collide. */
export function mealIdsFor(drafts: readonly MealDraft[]): () => string {
  const ids = drafts.map(draft => `meal-${draft.photos[0]!.id}`);
  let next = 0;
  return () => ids[next++]!;
}

/** "2, 5~9" for ascending places, so a long run of failures stays short. */
function positionRanges(positions: readonly number[]): string {
  const ranges: [number, number][] = [];
  for (const position of positions) {
    const last = ranges.at(-1);
    if (last && last[1] === position - 1) last[1] = position;
    else ranges.push([position, position]);
  }
  return ranges
    .map(([from, to]) => (from === to ? `${from}` : `${from}~${to}`))
    .join(', ');
}

/** Why photos were left out and, for an album selection of several, which ones. */
export function failureNotice(
  failures: readonly MealPhotoImportFailure[],
  positions?: readonly number[],
): string | undefined {
  if (failures.length === 0) return undefined;
  if (positions?.length) {
    const which = t('diet.review.failedPositions', {
      positions: positionRanges(positions),
    });
    return new Set(failures).size === 1
      ? `${which}\n${importFailureMessage(failures[0]!)}`
      : which;
  }
  return failures.length === 1
    ? importFailureMessage(failures[0]!)
    : t('diet.review.failed', { count: failures.length });
}

const noRetry = async () => false;

/**
 * `askToRetrySave` gets the save error message and the photo source for a camera shot or a
 * single album photo and resolves true to save the same photos again; without it a failed save
 * gives up at once.
 */
export async function registerAddedPhotos(
  outcome: AddPhotoOutcome,
  repository: DietRepository,
  now: string,
  askToRetrySave: (
    message: string,
    source: AddPhotoSource,
  ) => Promise<boolean> = noRetry,
  ready?: () => Promise<boolean>,
  operation?: AlbumImportOperation,
): Promise<RegistrationStep> {
  if (outcome.kind === 'cancelled' || outcome.kind === 'camera_denied')
    return { kind: 'none' };
  if (outcome.kind === 'error')
    return { kind: 'notice', message: outcome.message };
  const { photos, failures, failedPositions, registered } = outcome;
  const discard = () =>
    repository
      .discardPhotos(
        photos.map(photo => photo.id),
        operation?.signal.aborted,
      )
      .catch(() => undefined);
  if (ready && !(await ready())) {
    await discard();
    return { kind: 'none' };
  }
  const failed = failureNotice(failures, failedPositions);
  const leftOut = [
    registered > 0 ? t('diet.review.registered', { count: registered }) : null,
    outcome.albumRetry ? null : failed,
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
      review: {
        drafts: suggestMealDrafts(photos),
        registered,
        failures,
        failedPositions,
        ...(outcome.albumRetry ? { albumRetry: outcome.albumRetry } : {}),
      },
    };
  const drafts = [{ key: photos[0]!.id, photos }];
  for (;;) {
    if (ready && !(await ready())) {
      await discard();
      return { kind: 'none' };
    }
    try {
      const result = await repository.saveDrafts(
        drafts,
        mealIdsFor(drafts),
        now,
        operation?.acceptPhotos,
      );
      if (result.status === 'already_registered')
        return { kind: 'notice', ...alreadyRegisteredNotice(result.mealId) };
      // Duplicates removed before saving are reported too, even when one photo is left.
      return {
        kind: 'saved',
        mealId: result.mealIds[0]!,
        notice: leftOut.length ? leftOut.join('\n') : undefined,
      };
    } catch (error) {
      // `saveDrafts` keeps the unsaved files on failure. A camera shot exists nowhere else, so
      // the same photos are saved again on retry and discarded only when the person gives up;
      // launch reconciliation removes them if the app stops while the question is open (#3285).
      if (ready && !(await ready())) {
        await discard();
        return { kind: 'none' };
      }
      const message = dietErrorMessage(error);
      const retry = await askToRetrySave(message, outcome.source).catch(
        () => false,
      );
      if (retry) continue;
      await discard();
      return { kind: 'notice', message };
    }
  }
}
