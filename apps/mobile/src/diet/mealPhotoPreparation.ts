import { waitForAlbumSignal } from './albumImportOperation';
import type { AlbumRetrySelection } from './albumRetrySelection';
import type { DietRepository } from './dietRepository';
import type {
  AddPhotoOutcome,
  AddPhotoPorts,
  AddPhotoSource,
} from './mealPhotoAdd';
import { dietErrorMessage } from './mealPhotoErrors';
import { runOnce } from './interruptibleRun';
import type { MealPhotoImportResult } from './mealPhotoNative';
import {
  deviceUtcOffsetMinutes,
  prepareImportedPhotos,
} from './mealRegistration';

export async function prepareAddResults(
  source: AddPhotoSource,
  results: MealPhotoImportResult[],
  ports: AddPhotoPorts,
  cameraAt: string | null,
  albumRetry?: AlbumRetrySelection,
): Promise<AddPhotoOutcome> {
  ports.operation.rememberPhotos(results);
  try {
    if (ports.ready && !(await ports.ready())) {
      if (
        !ports.operation.signal.aborted ||
        source !== 'album' ||
        !ports.retrying
      )
        albumRetry?.release();
      await discardImportedPhotos(
        ports.repository,
        results,
        ports.operation.signal.aborted,
      );
      return { kind: 'cancelled' };
    }
    const at = (ports.now ?? (() => new Date()))();
    const prepared = prepareImportedPhotos(results, {
      now: at.toISOString(),
      deviceOffsetMinutes: deviceUtcOffsetMinutes(at),
      cameraAt,
    });
    // The copy cleanup already has an exact debt owner; cancellation may stop waiting for it.
    await waitForAlbumSignal(
      ports.repository.discardPhotos(prepared.repeatedIds),
      ports.operation.signal,
    );
    if (ports.operation.signal.aborted) {
      if (!ports.retrying) albumRetry?.release();
      await discardImportedPhotos(ports.repository, results, true);
      return { kind: 'cancelled' };
    }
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
            ports.repository.withoutRegistered(
              prepared.photos,
              ports.operation.acceptPhotos,
            ),
          );
    if (ports.operation.signal.aborted) {
      if (!ports.retrying) albumRetry?.release();
      await discardImportedPhotos(
        ports.repository,
        results,
        ports.operation.signal.aborted,
      );
      return { kind: 'cancelled' };
    }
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
    await discardImportedPhotos(
      ports.repository,
      results,
      ports.operation.signal.aborted,
    );
    if (ports.ready && !(await ports.ready())) {
      if (!ports.operation.signal.aborted || !ports.retrying)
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
export async function discardImportedPhotos(
  repository: DietRepository,
  results: readonly MealPhotoImportResult[],
  deferred = false,
) {
  const ids = results.flatMap(result =>
    result.status === 'stored' ? [result.id] : [],
  );
  if (ids.length)
    await repository.discardPhotos(ids, deferred).catch(() => undefined);
}

/** A cancellation arriving between preparation and its caller's continuation still owns these copies. */
export async function discardCancelledOutcome(
  repository: DietRepository,
  outcome: AddPhotoOutcome,
  releaseSelection: boolean,
) {
  if (outcome.kind === 'prepared')
    await repository.discardPhotos(
      outcome.photos.map(photo => photo.id),
      true,
    );
  if (
    releaseSelection &&
    (outcome.kind === 'prepared' || outcome.kind === 'error')
  )
    outcome.albumRetry?.release();
}
