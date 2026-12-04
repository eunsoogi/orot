import type { SqlDatabase } from '@orot/storage';
import type { SelectedOverviewSnapshot } from '../routes/overview/selectedOverviewSnapshot';
import { createNativeProtectedDataWitness } from './nativeProtectedData';
import type { OverviewReadContinuity } from './overviewReadContinuity';
import { acquireIndependentReadEpoch } from './protectedReadEpoch';

type SecureStorage = Pick<
  typeof import('./secureDatabase'),
  'readIsolatedOverview' | 'isCurrentLocalAgentMemoryDatabase'
>;

/** Connection-relative cookie catches committed writes by another handle. */
async function version(owner: SqlDatabase) {
  const result = await owner.execute(
    'SELECT data_version FROM pragma_data_version',
  );
  const value = result.rows[0]?.data_version;
  return result.rows.length === 1 &&
    typeof value === 'number' &&
    Number.isSafeInteger(value)
    ? value
    : undefined;
}

export type StartupOverviewLoan = {
  snapshot: SelectedOverviewSnapshot;
  continuity?: OverviewReadContinuity;
  traceAttempt?: number;
  current(): boolean;
  confirm(): Promise<boolean>;
};

/** The appearance entry has already opened local storage. Borrow only the
 * exact configured owner; a startup writer may decline this optional read. */
export async function prepareStartupOverviewProjection(
  storage: SecureStorage,
  owner: SqlDatabase,
  now: Date,
  controller: AbortController,
): Promise<StartupOverviewLoan | undefined> {
  const { signal } = controller;
  const protection = createNativeProtectedDataWitness();
  if (!protection?.isForeground() || signal.aborted) return;
  if (signal.aborted || !storage.isCurrentLocalAgentMemoryDatabase(owner))
    return;
  const epoch = acquireIndependentReadEpoch(owner);
  if (!epoch) return;
  const retire = () => controller.abort();
  const stopWrites = epoch.beforeDispatch(retire);
  let stopProtection: (() => void) | undefined;
  const release = () => {
    stopWrites?.();
    stopProtection?.();
    epoch.dispose();
  };
  signal.addEventListener('abort', release, { once: true });
  let transferred = false;
  const current = () =>
    !signal.aborted &&
    protection.isForeground() &&
    storage.isCurrentLocalAgentMemoryDatabase(owner) &&
    epoch.current();
  const confirmProtection = async () =>
    current() && (await protection.confirmAvailable()) && current();
  try {
    stopProtection = protection.subscribeToLoss(retire);
    if (signal.aborted) stopProtection();
    if (!stopWrites || !(await confirmProtection())) return;
    const originalVersion = await version(owner);
    if (originalVersion === undefined || !current()) return;
    const confirm = async () =>
      current() &&
      (await version(owner)) === originalVersion &&
      (await confirmProtection());

    let snapshot: SelectedOverviewSnapshot | undefined;
    let continuity: OverviewReadContinuity | undefined;
    let traceAttempt: number | undefined;
    const outcome = await storage.readIsolatedOverview(
      now,
      signal,
      (value, proof, attempt) => {
        if (!current()) return;
        snapshot = value;
        // Preserve the reader's optional proof; the startup loan never grants one.
        continuity = proof;
        traceAttempt = attempt;
      },
    );
    if (outcome !== 'published' || !snapshot || !current()) return;
    transferred = true;
    return {
      snapshot,
      current,
      confirm,
      ...(continuity ? { continuity } : {}),
      // This ID belongs to the snapshot and grants no access to it.
      ...(traceAttempt === undefined ? {} : { traceAttempt }),
    };
  } finally {
    if (!transferred) retire();
  }
}
