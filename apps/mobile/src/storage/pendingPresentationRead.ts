import { AppState } from 'react-native';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { createNativeProtectedDataWitness } from './nativeProtectedData';

/**
 * Own just the unfinished part of a display read. A suspended attempt cannot
 * publish an error or race its replacement, even if native never replies.
 * Once the caller has settled, remove both observers. These retries are for
 * reads only, never for an upload, a mutation or an AI request.
 */
export function pendingPresentationRead(
  read: (signal: AbortSignal) => Promise<void>,
  failed: () => void,
  requireAvailableFile = false,
) {
  const protection = createNativeProtectedDataWitness();
  let operation: AbortController | undefined;
  let checkingAccess = false;
  let locked = false;
  let disposed = false;
  const pause = () => {
    const stale = operation;
    operation = undefined;
    checkingAccess = false;
    stale?.abort();
  };
  const wake = async () => {
    if (
      disposed ||
      locked ||
      operation ||
      AppState.currentState === 'background' ||
      AppState.currentState === 'inactive'
    )
      return;
    const work = new AbortController();
    operation = work;
    try {
      if (requireAvailableFile && protection) {
        checkingAccess = true;
        const available = await protection.confirmAvailable();
        if (operation !== work) return;
        checkingAccess = false;
        if (!available) {
          operation = undefined;
          return;
        }
      }
      if (operation === work) await read(work.signal);
    } catch {
      if (operation === work) failed();
    } finally {
      if (operation === work) {
        disposed = true;
        phase.remove();
        stop?.();
      }
    }
  };
  const phase = subscribeToAppStateChanges(next => {
    if (next === 'active') wake();
    else pause();
  });
  const stop = protection?.subscribeToLoss(
    () => {
      locked = true;
      pause();
    },
    () => {
      locked = false;
      // A reader mounted after lock can still be waiting for a pre-unlock
      // answer. Supersede that probe, never a read already admitted.
      if (checkingAccess) pause();
      wake();
    },
  );
  wake();
  return () => {
    if (!disposed) {
      disposed = true;
      phase.remove();
      stop?.();
    }
    pause();
  };
}
