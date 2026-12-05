import { BoundReadRevisionChanged } from '../storage/boundReadResultWitness';

// A foreground turn can race more than one short committed write.
const maxFirstPageRevisionRestarts = 2;

/** Retry only witnessed transient first-page failures. Never resume an old
 * cursor or retry an ordinary SQL error, lost owner, or refused protection.
 * Reads never wait for writer settlement: a concurrent writer cannot refuse a
 * committed page, so there is no writer-settlement recovery. */
export async function recoverRecentRead<T>({
  read,
  reset,
  verify,
  current,
  signal,
  firstPage,
}: {
  read: () => Promise<T>;
  reset: () => void;
  verify: () => Promise<boolean>;
  current: () => boolean;
  signal: AbortSignal;
  firstPage: boolean;
}): Promise<T> {
  let revisions = 0;
  for (;;) {
    try {
      return await read();
    } catch (error) {
      if (!firstPage || !current()) throw error;
      if (
        signal.aborted ||
        !(error instanceof BoundReadRevisionChanged) ||
        revisions >= maxFirstPageRevisionRestarts
      )
        throw error;
      revisions++;
      reset();
      if (!(await verify()) || !current()) throw error;
    }
  }
}
