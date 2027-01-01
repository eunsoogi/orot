/** Work that a clear must neither interrupt nor overtake. */
export type LocalDataClearRefusal = 'recording' | 'voice' | 'backup';

export class LocalDataClearRefused extends Error {
  constructor(readonly reason: LocalDataClearRefusal) {
    super(`Deleting all data is refused during ${reason}.`);
  }
}

const running = new Map<() => boolean, LocalDataClearRefusal>();
let clearing = 0;
let pendingAllFiles = false;

/** The durable all marker keeps the existing activity barrier until narrowed. */
export function notePendingAllFiles(pending: boolean) {
  pendingAllFiles = pending;
}

/** Registers a question that a clear asks before it changes anything. */
export function trackLocalActivity(
  reason: LocalDataClearRefusal,
  isActive: () => boolean,
) {
  running.set(isActive, reason);
  return () => {
    running.delete(isActive);
  };
}

export function activeLocalWork(): LocalDataClearRefusal | undefined {
  for (const [isActive, reason] of running) if (isActive()) return reason;
}

export function isClearingLocalData() {
  return clearing > 0 || pendingAllFiles;
}

/** Runs work that reads or writes the person's files or the database file as
 * a whole. It is refused while a clear runs, and refuses one until it ends. */
export async function duringLocalActivity<T>(
  reason: LocalDataClearRefusal,
  work: () => Promise<T>,
): Promise<T> {
  if (isClearingLocalData()) throw new Error('All data is being deleted.');
  const stop = trackLocalActivity(reason, () => true);
  try {
    return await work();
  } finally {
    stop();
  }
}

/** Keeps new recordings, backups and restores out until `work` settles. */
export async function whileClearingLocalData<T>(
  work: () => Promise<T>,
): Promise<T> {
  clearing++;
  try {
    return await work();
  } finally {
    clearing--;
  }
}
