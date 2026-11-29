import { BoundReadRevisionChanged } from '../storage/boundReadResultWitness';
import { RecentWriterStillSettling } from '../storage/recentReadWriterSettlement';

// A foreground turn can race more than one short committed write.
const maxFirstPageRevisionRestarts = 2;

/** Retry only witnessed transient first-page failures. Never resume an old
 * cursor or retry an ordinary SQL error, lost owner, or refused protection. */
export async function recoverRecentRead<T>({
  read,
  reset,
  verify,
  current,
  signal,
  firstPage,
  canAwaitWriter,
}: {
  read: () => Promise<T>;
  reset: () => void;
  verify: () => Promise<boolean>;
  current: () => boolean;
  signal: AbortSignal;
  firstPage: boolean;
  canAwaitWriter: boolean;
}): Promise<T> {
  let writerRecoveryUsed = false;
  let revisions = 0;
  for (;;) {
    try {
      return await read();
    } catch (error) {
      if (!firstPage || !current()) throw error;
      if (error instanceof RecentWriterStillSettling) {
        if (!canAwaitWriter || writerRecoveryUsed) throw error;
        writerRecoveryUsed = true;
        reset();
        if (!(await error.wait(signal))) throw error;
      } else {
        if (
          !(error instanceof BoundReadRevisionChanged) ||
          revisions >= maxFirstPageRevisionRestarts
        )
          throw error;
        revisions++;
        reset();
      }
      if (!(await verify()) || !current()) throw error;
    }
  }
}
