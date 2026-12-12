import { MEAL_LIMITS } from '@orot/domain';
import { t } from '../i18n';
import type { DietRepository } from './dietRepository';
import {
  mealPhotoErrorCode,
  type MealPhotoImportFailure,
  type MealPhotoImportResult,
  type MealPhotoNative,
} from './mealPhotoNative';
import {
  deviceUtcOffsetMinutes,
  prepareImportedPhotos,
  type PreparedMealPhoto,
} from './mealRegistration';

/**
 * The add-photo flow shared by the home screen and the meal detail (SPEC 5.1).
 * The album needs no permission; the camera asks only when "사진 찍기" is first used.
 * Camera shots continue with "한 장 더 찍기" up to the remaining photo slots.
 */
export type AddPhotoSource = 'camera' | 'album';

export type AddPhotoOutcome =
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'camera_denied' }
  | {
      readonly kind: 'prepared';
      readonly source: AddPhotoSource;
      readonly photos: readonly PreparedMealPhoto[];
      readonly failures: readonly MealPhotoImportFailure[];
      readonly registered: number;
    }
  | { readonly kind: 'error'; readonly message: string };

export interface AddPhotoPorts {
  readonly native: MealPhotoNative;
  readonly repository: DietRepository;
  /** Asks whether to take another shot; resolves true for "한 장 더 찍기". */
  readonly askForAnotherShot: (taken: number) => Promise<boolean>;
  readonly now?: () => Date;
  readonly ready?: () => Promise<boolean>;
}

export const ALBUM_PICK_LIMIT = 10;

/** Copy for a failed import or file operation (SPEC 10.1). */
export function importFailureMessage(reason: MealPhotoImportFailure): string {
  switch (reason) {
    case 'unsupported':
      return t('diet.error.unsupported');
    case 'too_large':
      return t('diet.error.tooLarge');
    case 'protection_unavailable':
      return t('diet.error.locked');
    case 'storage_full':
      return t('diet.error.storageFull');
    default:
      return t('diet.error.saveFailed');
  }
}

export function dietErrorMessage(error: unknown): string {
  switch (mealPhotoErrorCode(error)) {
    case 'MEAL_PHOTO_PROTECTION_UNAVAILABLE':
      return t('diet.error.locked');
    case 'MEAL_PHOTO_STORAGE_FULL':
      return t('diet.error.storageFull');
    case 'MEAL_PHOTO_UNAVAILABLE':
      return t('diet.error.unavailable');
    default:
      switch ((error as Error | null)?.name) {
        case 'MealPhotoLimitError':
          return t('diet.error.photoLimit');
        case 'MealPhotoAlreadyRegisteredError':
          return t('diet.alreadyRegistered');
        default:
          return t('diet.error.saveFailed');
      }
  }
}

async function cameraAllowed({
  native,
  ready,
}: AddPhotoPorts): Promise<boolean> {
  const status = await native.cameraStatus();
  if (ready && !(await ready())) return false;
  if (status === 'authorized') return true;
  if (status === 'notDetermined') return native.requestCameraAccess();
  return false;
}

async function captureShots(
  ports: AddPhotoPorts,
  limit: number,
  now: () => Date,
): Promise<{ results: MealPhotoImportResult[]; cameraAt: string } | null> {
  const results: MealPhotoImportResult[] = [];
  let cameraAt: string | null = null;
  let stored = 0;
  // Only stored shots use a photo slot. A failed shot with nothing stored yet ends the
  // flow with its failure notice instead of asking about "0장".
  while (stored < limit) {
    if (ports.ready && !(await ports.ready())) break;
    const shot = await ports.native.capturePhoto();
    if (shot.length === 0) break;
    cameraAt ??= now().toISOString();
    results.push(...shot);
    stored = results.filter(result => result.status === 'stored').length;
    if (stored === 0 || stored >= limit) break;
    if (ports.ready && !(await ports.ready())) break;
    if (!(await ports.askForAnotherShot(stored))) break;
  }
  return cameraAt ? { results, cameraAt } : null;
}

/**
 * Runs one add: picks or captures, stores files, resolves times, and drops duplicates.
 * `remaining` is the free slots of an existing meal; without it the add registers new
 * meals, so the album allows 10 photos and the camera fills one meal of 5.
 */
export async function addMealPhotos(
  source: AddPhotoSource,
  ports: AddPhotoPorts,
  remaining?: number,
): Promise<AddPhotoOutcome> {
  const now = ports.now ?? (() => new Date());
  try {
    let results: MealPhotoImportResult[];
    let cameraAt: string | null = null;
    if (ports.ready && !(await ports.ready())) return { kind: 'cancelled' };
    if (source === 'camera') {
      if (!(await cameraAllowed(ports))) return { kind: 'camera_denied' };
      const captured = await captureShots(
        ports,
        remaining ?? MEAL_LIMITS.photosPerMeal,
        now,
      );
      if (!captured) return { kind: 'cancelled' };
      ({ results, cameraAt } = captured);
    } else {
      results = await ports.native.pickPhotos(
        Math.min(remaining ?? ALBUM_PICK_LIMIT, ALBUM_PICK_LIMIT),
      );
      if (results.length === 0) return { kind: 'cancelled' };
    }
    if (ports.ready && !(await ports.ready())) {
      const imported = results.flatMap(result =>
        result.status === 'stored' ? [result.id] : [],
      );
      await ports.repository.discardPhotos(imported).catch(() => undefined);
      return { kind: 'cancelled' };
    }
    const at = now();
    const prepared = prepareImportedPhotos(results, {
      now: at.toISOString(),
      deviceOffsetMinutes: deviceUtcOffsetMinutes(at),
      cameraAt,
    });
    await ports.repository.discardPhotos(prepared.repeatedIds);
    // A single photo goes straight to saving, where a duplicate reports the meal that owns it.
    if (prepared.photos.length <= 1)
      return {
        kind: 'prepared',
        source,
        photos: prepared.photos,
        failures: prepared.failures,
        registered: 0,
      };
    const { photos, registered } = await ports.repository.withoutRegistered(
      prepared.photos,
    );
    return {
      kind: 'prepared',
      source,
      photos,
      failures: prepared.failures,
      registered,
    };
  } catch (error) {
    return { kind: 'error', message: dietErrorMessage(error) };
  }
}
