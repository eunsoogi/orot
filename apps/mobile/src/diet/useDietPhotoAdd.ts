import { useCallback, useRef, useState } from 'react';
import type { DietRepository } from './dietRepository';
import {
  askForAnotherShot,
  chooseAddPhotoSource,
  explainCameraDenied,
} from './dietPrompts';
import {
  addMealPhotos,
  dietErrorMessage,
  type AddPhotoOutcome,
} from './mealPhotoAdd';
import { mealPhotoNative } from './mealPhotoNative';
import { recoverDietOnce } from './useDietDay';

/**
 * Starts "사진 추가": choose camera or album, handle camera permission, then return the
 * prepared photos. Only one add runs at a time; `busy` covers picking and processing.
 */
export function useDietPhotoAdd(repository: DietRepository) {
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const run = useCallback(
    async (remaining?: number): Promise<AddPhotoOutcome> => {
      if (running.current) return { kind: 'cancelled' };
      running.current = true;
      setBusy(true);
      try {
        // Launch reconciliation removes files without a row. New files exist before their
        // rows, so an import must not overlap it, or it deletes the photos being added (#3247).
        await recoverDietOnce(repository);
        const native = mealPhotoNative();
        const source = await chooseAddPhotoSource(await native.cameraStatus());
        if (!source) return { kind: 'cancelled' };
        const ports = { native, repository, askForAnotherShot };
        const outcome = await addMealPhotos(source, ports, remaining);
        if (outcome.kind !== 'camera_denied') return outcome;
        return (await explainCameraDenied())
          ? addMealPhotos('album', ports, remaining)
          : { kind: 'cancelled' };
      } catch (error) {
        return { kind: 'error', message: dietErrorMessage(error) };
      } finally {
        running.current = false;
        setBusy(false);
      }
    },
    [repository],
  );
  return { busy, run };
}
