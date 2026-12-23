import type { InterruptibleRun } from './interruptibleRun';
import { mealPhotoNative, type DayPhoto } from './mealPhotoNative';

/** Copies one original into the meal photo store. Resolves null when it could
 * not be stored, which the retry sheet offers again by itself. */
export function copyDayOriginal(
  asset: DayPhoto,
  day: string,
  run: InterruptibleRun,
) {
  return run(async () => {
    const original = await mealPhotoNative().dayPhoto(
      asset.assetLocalId,
      day,
      asset.revision ?? asset.contentHash,
    );
    if (original?.status !== 'stored') throw new Error('Not stored');
    return original;
  }).catch(() => null);
}
