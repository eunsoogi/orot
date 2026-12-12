import type { SqlDatabase } from '@orot/storage';

let read: (() => SqlDatabase | undefined) | undefined;

/** Registers a passive accessor, never a database-opening operation. */
export function bindCanonicalEvidenceOwner(
  getReadyOwner: () => SqlDatabase | undefined,
) {
  read = getReadyOwner;
}

export function currentCanonicalEvidenceOwner() {
  return read?.();
}
