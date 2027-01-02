import type { NativeSettledTransaction } from '../../storage/nativeTransactionSettlement';
import { createDatabase } from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';

/** Actual test SQLite connection wrapped with the native settlement/retirement contract. */
export function recordingDeletionConnection() {
  const sqlite = createDatabase();
  const transactionWithSettlement: NativeSettledTransaction = async (
    work,
    observe,
  ) => {
    try {
      await sqlite.transaction(work);
      observe('committed');
    } catch (error) {
      observe('unconfirmed');
      throw error;
    }
  };
  let closed = false;
  const close = async () => {
    if (!closed) await sqlite.closeAsync!();
    closed = true;
  };
  const publish = jest.fn(() => !closed);
  const database = Object.assign(sqlite, {
    selectOwnedTransactions: jest.fn(),
    transactionWithSettlement,
    closeOwnedPhysical: close,
  });
  return {
    database,
    close,
    publish,
    isCurrent: () => !closed,
    releaseAfterClose: () => closed,
  };
}
