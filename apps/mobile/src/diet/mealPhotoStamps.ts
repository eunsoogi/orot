import type { StoredMeal } from '@orot/storage';
import { appLocaleTag, t } from '../i18n';
import type {
  MealPhotoNative,
  MealPhotoStampRequest,
  MealPhotoStampResult,
} from './mealPhotoNative';

/** Cache v2 draws exact per-photo capture/import values, not editable meal time. */
export const MEAL_PHOTO_STAMP_FORMAT_VERSION = 2;
type Photo = Pick<
  StoredMeal['photos'][number],
  'id' | 'capturedAt' | 'utcOffsetMinutes' | 'timeSource'
>;

export function mealPhotoStampRequest(
  photo: Photo,
  locale: string = appLocaleTag(),
): MealPhotoStampRequest | undefined {
  const { id, capturedAt, utcOffsetMinutes, timeSource } = photo;
  if (
    !/(?:Z|[+-]\d{2}:\d{2})$/u.test(capturedAt) ||
    !Number.isInteger(utcOffsetMinutes) ||
    Math.abs(utcOffsetMinutes) > 14 * 60 ||
    (timeSource !== 'camera' &&
      timeSource !== 'exif' &&
      timeSource !== 'asset' &&
      timeSource !== 'imported')
  )
    return;
  const local = new Date(Date.parse(capturedAt) + utcOffsetMinutes * 60_000);
  if (!Number.isFinite(local.getTime())) return;
  const clock = local.toISOString().slice(11, 16);
  const date = new Intl.DateTimeFormat(locale, {
    calendar: 'gregory',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(local);
  const provenance =
    timeSource === 'imported' ? ' · ' + t('diet.time.source.imported') : '';
  const text = clock + '\n' + date + provenance;
  // Versioned and source-bound at the exact saved photo; no prior format aliases this key.
  const key = JSON.stringify([
    MEAL_PHOTO_STAMP_FORMAT_VERSION,
    id,
    capturedAt,
    utcOffsetMinutes,
    timeSource,
    locale,
    text,
  ]);
  return { id, text, key };
}

export function mealPhotoStampKey(photo: Photo): string | undefined {
  return mealPhotoStampRequest(photo)?.key;
}

export function stampMealPhotos(
  native: MealPhotoNative,
  photos: readonly Photo[],
): Promise<Record<string, MealPhotoStampResult>> {
  const requests = photos.flatMap(photo => {
    const request = mealPhotoStampRequest(photo);
    return request ? [request] : [];
  });
  return requests.length
    ? native.ensureStampedPhotos(requests)
    : Promise.resolve({});
}
