import { optionalNativeModule } from '../native/requireNativeModule';
import { isSendablePhotoJPEG } from '../aiFeatures/integration/conversationModelPhotoInput';
import type { MealPhoto } from '@orot/domain';

/** At most this many photos of one meal are sent, the first ones in display order. */
export const MEAL_MENU_RECOGNITION_PHOTO_LIMIT = 3;
/** Total decoded size of one request, the same bound as conversation photos. */
const MAX_TOTAL_BYTES = 4 * 1024 * 1024;

/**
 * Source of the photos sent to find menu names. It receives photo ids only and returns
 * freshly re-encoded JPEGs made from the clean stored copy `<id>.jpg`: long edge 1440px,
 * at most 2MB each, no metadata (`ConversationPhotoNormalizer`). The time-stamped copy
 * `<id>.stamped.jpg` is never a source, because a stamped time must not leave the device.
 */
export interface MealMenuRecognitionPhotoSource {
  cleanPhotos(photoIds: readonly string[]): Promise<readonly string[]>;
}

export interface MealMenuRecognitionPhotoPlan {
  /** Photo ids to send, in display order. */
  readonly photoIds: readonly string[];
  /** All photos of the meal, for "사진 5장 중 앞의 3장으로 찾았어요." */
  readonly photoCount: number;
}

export function planMealMenuRecognitionPhotos(
  photos: readonly Pick<MealPhoto, 'id' | 'order'>[],
): MealMenuRecognitionPhotoPlan {
  const ordered = [...photos].sort((a, b) => a.order - b.order);
  return {
    photoIds: ordered
      .slice(0, MEAL_MENU_RECOGNITION_PHOTO_LIMIT)
      .map(photo => photo.id),
    photoCount: ordered.length,
  };
}

const decodedBytes = (base64: string) =>
  (base64.length / 4) * 3 -
  (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0);

/**
 * Keeps the leading photos whose total stays within one request's bound. Returns
 * `null` when a photo is not a bounded JPEG, so nothing malformed is ever sent.
 */
export function boundRecognitionPhotos(
  jpegs: readonly string[],
): readonly string[] | null {
  const kept: string[] = [];
  let total = 0;
  for (const jpeg of jpegs.slice(0, MEAL_MENU_RECOGNITION_PHOTO_LIMIT)) {
    if (typeof jpeg !== 'string' || !isSendablePhotoJPEG(jpeg)) return null;
    total += decodedBytes(jpeg);
    if (total > MAX_TOTAL_BYTES) break;
    kept.push(jpeg);
  }
  return kept.length ? kept : null;
}

interface NativeRecognitionPhotos {
  cleanRecognitionPhotos(ids: readonly string[]): Promise<unknown>;
}

/** Native source (`MealMenuRecognitionPhotoModule.swift`). */
export const nativeMealMenuRecognitionPhotos: MealMenuRecognitionPhotoSource = {
  async cleanPhotos(photoIds) {
    const module = optionalNativeModule<NativeRecognitionPhotos>(
      'MealMenuRecognitionPhotoModule',
    );
    if (!module) throw new Error('Meal photo export is unavailable.');
    const value = await module.cleanRecognitionPhotos([...photoIds]);
    if (!Array.isArray(value) || value.some(item => typeof item !== 'string'))
      throw new Error('Invalid meal photo export.');
    return value as string[];
  },
};
