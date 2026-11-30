import type { SqlTransaction } from '@orot/storage';

export type ScopedHealthKitCommitFailure = Readonly<{
  original: unknown;
  rolledBack: boolean;
}>;

/** Pinned OP-SQLite finalizes the same callback's control only after its
 * synchronous native call returns. No fallback cleanup can mint this receipt. */
export function commitScopedHealthKitMetadata(
  transaction: SqlTransaction,
  exact: () => boolean,
): ScopedHealthKitCommitFailure | undefined {
  try {
    transaction.commit();
  } catch (original) {
    let rolledBack = false;
    try {
      if (exact()) {
        transaction.rollback();
        rolledBack = exact();
      }
    } catch {
      // Missing or ambiguous native settlement never authorizes another read.
    }
    return { original, rolledBack };
  }
}
