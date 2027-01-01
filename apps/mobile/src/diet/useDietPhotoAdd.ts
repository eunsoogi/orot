import { useCallback, useRef, useState } from 'react';
import type { AlbumRetrySelection } from './albumRetrySelection';
import type { DietRepository } from './dietRepository';
import type { InterruptibleRun } from './interruptibleRun';
import {
  askForAnotherShot,
  chooseAddPhotoSource,
  explainCameraDenied,
} from './dietPrompts';
import {
  addMealPhotos,
  dietErrorMessage,
  retryAlbumPhotos,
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
    async (
      ready?: () => Promise<boolean>,
      repeat?: InterruptibleRun,
      retry?: { selection: AlbumRetrySelection; ids: readonly string[] },
    ): Promise<AddPhotoOutcome> => {
      if (running.current) return { kind: 'cancelled' };
      running.current = true;
      setBusy(true);
      try {
        // Launch reconciliation removes files without a row. New files exist before their
        // rows, so an import must not overlap it, or it deletes the photos being added (#3247).
        await recoverDietOnce(repository);
        if (ready && !(await ready())) return { kind: 'cancelled' };
        const native = mealPhotoNative();
        if (retry)
          return retryAlbumPhotos(retry.selection, retry.ids, {
            native,
            repository,
            askForAnotherShot,
            ready,
            run: repeat,
          });
        const status = await native.cameraStatus();
        if (ready && !(await ready())) return { kind: 'cancelled' };
        const source = await chooseAddPhotoSource(status);
        if (!source) return { kind: 'cancelled' };
        const ports = {
          native,
          repository,
          askForAnotherShot,
          ready,
          run: repeat,
        };
        const outcome = await addMealPhotos(source, ports);
        if (outcome.kind !== 'camera_denied') return outcome;
        if (ready && !(await ready())) return { kind: 'cancelled' };
        return (await explainCameraDenied())
          ? addMealPhotos('album', ports)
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
