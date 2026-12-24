import { t } from '../i18n';
import type { DietRepository } from './dietRepository';
import { runOnce, type InterruptibleRun } from './interruptibleRun';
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
 * Camera shots continue with "한 장 더 찍기" until the person is done.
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
      /** Places of the failed photos in an album selection of several, from 1. */
      readonly failedPositions?: readonly number[];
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
  /** Repeats the duplicate check when a background or lock broke it. */
  readonly run?: InterruptibleRun;
}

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
  now: () => Date,
): Promise<{ results: MealPhotoImportResult[]; cameraAt: string } | null> {
  const results: MealPhotoImportResult[] = [];
  let cameraAt: string | null = null;
  let stored = 0;
  // A failed shot with nothing stored yet ends the
  // flow with its failure notice instead of asking about "0장".
  for (;;) {
    if (ports.ready && !(await ports.ready())) break;
    const shot = await ports.native.capturePhoto();
    if (shot.length === 0) break;
    cameraAt ??= now().toISOString();
    results.push(...shot);
    stored = results.filter(result => result.status === 'stored').length;
    if (stored === 0) break;
    if (ports.ready && !(await ports.ready())) break;
    if (!(await ports.askForAnotherShot(stored))) break;
  }
  return cameraAt ? { results, cameraAt } : null;
}

/**
 * Runs one add: picks or captures, stores files, resolves times, and drops duplicates.
 * Neither the album nor the camera limits the number of photos; originals are read one at a
 * time by native code.
 */
export async function addMealPhotos(
  source: AddPhotoSource,
  ports: AddPhotoPorts,
): Promise<AddPhotoOutcome> {
  const now = ports.now ?? (() => new Date());
  try {
    let results: MealPhotoImportResult[];
    let cameraAt: string | null = null;
    if (ports.ready && !(await ports.ready())) return { kind: 'cancelled' };
    if (source === 'camera') {
      if (!(await cameraAllowed(ports))) return { kind: 'camera_denied' };
      const captured = await captureShots(ports, now);
      if (!captured) return { kind: 'cancelled' };
      ({ results, cameraAt } = captured);
    } else {
      results = await ports.native.pickPhotos();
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
    const failedPositions =
      source === 'album' && results.length > 1
        ? prepared.failedPositions
        : undefined;
    // A single photo goes straight to saving, where a duplicate reports the meal that owns it.
    if (prepared.photos.length <= 1)
      return {
        kind: 'prepared',
        source,
        photos: prepared.photos,
        failures: prepared.failures,
        failedPositions,
        registered: 0,
      };
    let checked: Awaited<ReturnType<DietRepository['withoutRegistered']>>;
    try {
      checked = await (ports.run ?? runOnce)(() =>
        ports.repository.withoutRegistered(prepared.photos),
      );
    } catch (error) {
      await ports.repository
        .discardPhotos(prepared.photos.map(photo => photo.id))
        .catch(() => undefined);
      if (ports.ready && !(await ports.ready())) return { kind: 'cancelled' };
      throw error;
    }
    const { photos, registered } = checked;
    return {
      kind: 'prepared',
      source,
      photos,
      failures: prepared.failures,
      failedPositions,
      registered,
    };
  } catch (error) {
    return { kind: 'error', message: dietErrorMessage(error) };
  }
}
