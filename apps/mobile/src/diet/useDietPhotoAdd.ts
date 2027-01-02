import { useCallback, useRef, useState } from 'react';
import {
  waitForAlbumSignal,
  type AlbumImportOperation,
} from './albumImportOperation';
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
      operation: AlbumImportOperation,
      ready?: () => Promise<boolean>,
      repeat?: InterruptibleRun,
      retry?: { selection: AlbumRetrySelection; ids: readonly string[] },
    ): Promise<AddPhotoOutcome> => {
      if (running.current) return { kind: 'cancelled' };
      running.current = true;
      setBusy(true);
      operation.show(true);
      try {
        // Launch reconciliation removes files without a row. New files exist before their
        // rows, so an import must not overlap it, or it deletes the photos being added (#3247).
        await waitForAlbumSignal(recoverDietOnce(repository), operation.signal);
        if (operation.signal.aborted) return { kind: 'cancelled' };
        if (ready && !(await ready())) return { kind: 'cancelled' };
        const native = mealPhotoNative();
        if (retry)
          return await retryAlbumPhotos(retry.selection, retry.ids, {
            native,
            repository,
            askForAnotherShot,
            ready,
            run: repeat,
            operation,
          });
        const status = await waitForAlbumSignal(
          native.cameraStatus(),
          operation.signal,
        );
        if (!status || operation.signal.aborted) return { kind: 'cancelled' };
        if (ready && !(await ready())) return { kind: 'cancelled' };
        operation.show(false);
        const source = await chooseAddPhotoSource(status);
        if (!source) return { kind: 'cancelled' };
        operation.show(source === 'album');
        const ports = {
          native,
          repository,
          askForAnotherShot,
          ready,
          run: repeat,
          operation,
        };
        const outcome = await addMealPhotos(source, ports);
        if (outcome.kind !== 'camera_denied') return outcome;
        if (ready && !(await ready())) return { kind: 'cancelled' };
        return (await explainCameraDenied())
          ? await addMealPhotos('album', ports)
          : { kind: 'cancelled' };
      } catch (error) {
        return operation.signal.aborted
          ? { kind: 'cancelled' }
          : { kind: 'error', message: dietErrorMessage(error) };
      } finally {
        running.current = false;
        setBusy(false);
      }
    },
    [repository],
  );
  return { busy, run };
}
