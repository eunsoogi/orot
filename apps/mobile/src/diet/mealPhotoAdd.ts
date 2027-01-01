import { AlbumRetrySelection } from './albumRetrySelection';
import { dietErrorMessage } from './mealPhotoErrors';
export { dietErrorMessage, importFailureMessage } from './mealPhotoErrors';
import type { DietRepository } from './dietRepository';
import { runOnce, type InterruptibleRun } from './interruptibleRun';
import {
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
      readonly albumRetry?: AlbumRetrySelection;
    }
  | {
      readonly kind: 'error';
      readonly message: string;
      readonly albumRetry?: AlbumRetrySelection;
    };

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
  try {
    let results: MealPhotoImportResult[];
    let cameraAt: string | null = null;
    if (ports.ready && !(await ports.ready())) return { kind: 'cancelled' };
    if (source === 'camera') {
      if (!(await cameraAllowed(ports))) return { kind: 'camera_denied' };
      const captured = await captureShots(
        ports,
        ports.now ?? (() => new Date()),
      );
      if (!captured) return { kind: 'cancelled' };
      ({ results, cameraAt } = captured);
    } else {
      results = await ports.native.pickPhotos();
      if (results.length === 0) return { kind: 'cancelled' };
    }
    return prepareAddResults(
      source,
      results,
      ports,
      cameraAt,
      source === 'album'
        ? AlbumRetrySelection.from(ports.native, results)
        : undefined,
    );
  } catch (error) {
    return { kind: 'error', message: dietErrorMessage(error) };
  }
}

/** Reuses the same import preparation for an explicitly selected failed picker original. */
export async function retryAlbumPhotos(
  selection: AlbumRetrySelection,
  ids: readonly string[],
  ports: AddPhotoPorts,
): Promise<AddPhotoOutcome> {
  try {
    if (ports.ready && !(await ports.ready())) return { kind: 'cancelled' };
    const { results, accepted } = await selection.read(ids);
    if (!accepted) {
      await discardImportedPhotos(ports.repository, results);
      return { kind: 'cancelled' };
    }
    return prepareAddResults('album', results, ports, null, selection);
  } catch (error) {
    return {
      kind: 'error',
      message: dietErrorMessage(error),
      albumRetry: selection,
    };
  }
}

async function prepareAddResults(
  source: AddPhotoSource,
  results: MealPhotoImportResult[],
  ports: AddPhotoPorts,
  cameraAt: string | null,
  albumRetry?: AlbumRetrySelection,
): Promise<AddPhotoOutcome> {
  try {
    if (ports.ready && !(await ports.ready())) {
      albumRetry?.release();
      await discardImportedPhotos(ports.repository, results);
      return { kind: 'cancelled' };
    }
    const at = (ports.now ?? (() => new Date()))();
    const prepared = prepareImportedPhotos(results, {
      now: at.toISOString(),
      deviceOffsetMinutes: deviceUtcOffsetMinutes(at),
      cameraAt,
    });
    await ports.repository.discardPhotos(prepared.repeatedIds);
    const failures = albumRetry
      ? albumRetry.items.map(item => item.reason)
      : prepared.failures;
    const failedPositions = albumRetry
      ? albumRetry.items.map(item => item.position)
      : source === 'album' && results.length > 1
        ? prepared.failedPositions
        : undefined;
    const retry = albumRetry ? { albumRetry } : {};
    // A single photo goes straight to saving, where a duplicate reports the meal that owns it.
    const { photos, registered } =
      prepared.photos.length <= 1
        ? { photos: prepared.photos, registered: 0 }
        : await (ports.run ?? runOnce)(() =>
            ports.repository.withoutRegistered(prepared.photos),
          );
    return {
      kind: 'prepared',
      source,
      photos,
      failures,
      ...retry,
      failedPositions,
      registered,
    };
  } catch (error) {
    await discardImportedPhotos(ports.repository, results);
    if (ports.ready && !(await ports.ready())) {
      albumRetry?.release();
      return { kind: 'cancelled' };
    }
    return {
      kind: 'error',
      message: dietErrorMessage(error),
      ...(albumRetry ? { albumRetry } : {}),
    };
  }
}
/** Discard only prepared IDs; the repository protects copies already owned by a stored meal. */
async function discardImportedPhotos(
  repository: DietRepository,
  results: readonly MealPhotoImportResult[],
) {
  const ids = results.flatMap(result =>
    result.status === 'stored' ? [result.id] : [],
  );
  if (ids.length) await repository.discardPhotos(ids).catch(() => undefined);
}
