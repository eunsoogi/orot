import type { MealEntry, MealPhoto } from '@orot/domain';
import type { MealPhotoFiles } from './mealPhotoNative';
import { mealPhotoStampRequest } from './mealPhotoStamps';
import type { MealPhotoDisplayStamp } from './MealPhotoView';
import type { MealPhotoStamps } from './useMealPhotoStamps';

/** Clean pixels are a valid display only when the meal has no trustworthy stamp request. */
export function mealPhotoPresentationStamp(
  photo: MealPhoto,
  meal: Pick<MealEntry, 'occurredAt' | 'utcOffsetMinutes'>,
  state: MealPhotoStamps | undefined,
  files: MealPhotoFiles | null | undefined,
): MealPhotoDisplayStamp | undefined {
  const request = mealPhotoStampRequest(photo, meal);
  if (!request) return undefined;
  if (files === undefined) return { status: 'missing' };
  const stamp = state?.results?.[photo.id];
  if (stamp?.status === 'ready') return { ...stamp, version: request.key };
  if (stamp?.status === 'missing') return stamp;
  if (stamp?.status === 'failed' || state?.failed || (state?.results && !stamp))
    return { status: 'failed' };
  return { status: 'preparing' };
}
