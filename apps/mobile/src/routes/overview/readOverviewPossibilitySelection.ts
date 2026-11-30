import type { SqlDatabase } from '@orot/storage';
import { readLatestOwnedPossibility } from '../../generatedReports/readLatestOwnedPossibility';
import type { SelectedPossibilityAdmission } from '../../generatedReports/selectedPossibilityAdmission';
import { awaitIndependentReadSettlement } from '../../storage/protectedReadEpoch';
import { readOverviewPredecessorPossibility } from './readOverviewPredecessorPossibility';

type Input = SelectedPossibilityAdmission & {
  readonly database: SqlDatabase;
  readonly activeLease: Readonly<{ id: string; version: number }>;
  readonly signal: AbortSignal;
  readonly stamp:
    Readonly<{ artifactId: string; createdAt: string }> | undefined;
  readonly confirmProtected: () => Promise<boolean>;
};

/** A local write may retire a painted report without changing its original.
 * Resume through the exact same protected read, not cached text or a new generation. */
export async function readOverviewPossibilitySelection({
  database,
  activeLease,
  signal,
  stamp,
  confirmProtected,
  ...admission
}: Input) {
  if (
    !admission.isCurrentDatabase(database) ||
    !(await awaitIndependentReadSettlement(database, undefined, signal)) ||
    !admission.isCurrentDatabase(database)
  )
    throw new Error('Report database owner is unavailable.');
  const detail = await readLatestOwnedPossibility(
    database,
    activeLease,
    signal,
    admission,
    stamp,
  );
  return detail || stamp || !admission.isCurrentDatabase(database)
    ? detail
    : readOverviewPredecessorPossibility(
        database,
        activeLease,
        signal,
        admission,
        confirmProtected,
      );
}
