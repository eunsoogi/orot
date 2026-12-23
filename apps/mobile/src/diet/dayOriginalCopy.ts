import { mealPhotoNative, type DayPhoto } from './mealPhotoNative';

/** Waits out a lock or background and repeats only a step they interrupted. */
export type InterruptibleRun = <T>(task: () => Promise<T>) => Promise<T>;

export const runOnce: InterruptibleRun = task => task();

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
