import type { ProtectedReadEpoch } from './protectedReadLease';

/** Take the exact enrolled physical readers after writer admission is closed. */
export function drainPhysicalReaders(epoch: ProtectedReadEpoch) {
  const readers = epoch.physicalReaders;
  if (!readers?.size) return;
  return Promise.all(readers).then(closed => closed.every(Boolean));
}

/** Call only inside tracked mutation admission, which bars newly enrolled
 * readers. Existing readers must close their native handles before dispatch. */
export function afterPhysicalReadersClose<T>(
  epoch: ProtectedReadEpoch,
  dispatch: () => Promise<T>,
): Promise<T>;
export function afterPhysicalReadersClose<T>(
  epoch: ProtectedReadEpoch,
  dispatch: () => T,
): T | Promise<T>;
export function afterPhysicalReadersClose<T>(
  epoch: ProtectedReadEpoch,
  dispatch: () => T | Promise<T>,
): T | Promise<T> {
  const readers = drainPhysicalReaders(epoch);
  if (!readers) return dispatch();
  return readers.then(closed => {
    if (!closed) throw new Error('The enrolled database reader did not close.');
    return dispatch();
  });
}
