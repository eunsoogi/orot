import { dateDisplayFormatter } from '../i18n/dateDisplay';
import type { StoredMeal } from '@orot/storage';
import { appLocaleTag } from '../i18n';
import type {
  MealPhotoNative,
  MealPhotoStampRequest,
  MealPhotoStampResult,
} from './mealPhotoNative';

/** Version 3 stamps the persisted meal time; never reuse prior capture-time variants. */
export const MEAL_PHOTO_STAMP_FORMAT_VERSION = 3;
type Photo = Pick<StoredMeal['photos'][number], 'id'>;
type MealTime = Pick<StoredMeal['meal'], 'occurredAt' | 'utcOffsetMinutes'>;

export function mealPhotoStampRequest(
  photo: Photo,
  meal: MealTime,
  locale: string = appLocaleTag(),
): MealPhotoStampRequest | undefined {
  const { id } = photo;
  const { occurredAt, utcOffsetMinutes } = meal;
  if (
    !/(?:Z|[+-]\d{2}:\d{2})$/u.test(occurredAt) ||
    !Number.isInteger(utcOffsetMinutes) ||
    Math.abs(utcOffsetMinutes) > 14 * 60
  )
    return;
  const local = new Date(Date.parse(occurredAt) + utcOffsetMinutes * 60_000);
  if (!Number.isFinite(local.getTime())) return;
  const clock = local.toISOString().slice(11, 16);
  const date = dateDisplayFormatter(locale, {
    calendar: 'gregory',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(local);
  const text = clock + '\n' + date;
  const key = JSON.stringify([
    MEAL_PHOTO_STAMP_FORMAT_VERSION,
    id,
    occurredAt,
    utcOffsetMinutes,
    locale,
    text,
  ]);
  return { id, text, key };
}

export function mealPhotoStampKey(
  photo: Photo,
  meal: MealTime,
): string | undefined {
  return mealPhotoStampRequest(photo, meal)?.key;
}

export function stampMealPhotos(
  native: MealPhotoNative,
  photos: readonly Photo[],
  meal: MealTime,
): Promise<Record<string, MealPhotoStampResult>> {
  const requests = photos.flatMap(photo => {
    const request = mealPhotoStampRequest(photo, meal);
    return request ? [request] : [];
  });
  return requests.length
    ? native.ensureStampedPhotos(requests)
    : Promise.resolve({});
}
