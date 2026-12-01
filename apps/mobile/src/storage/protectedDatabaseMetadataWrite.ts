import type { SqlDatabase } from '@orot/storage';
import type { createDatabaseAdmission } from './databaseAdmission';
import type { GuardedTransactionScope } from './guardedRecordTransaction';
import {
  nativeTransactionAttempt,
  type NativeSettledTransaction,
} from './nativeTransactionSettlement';
import {
  drainPhysicalReaders,
  type ProtectedReadEpoch,
} from './protectedReadLease';
import { markSettlementFailure } from './settlementFailureDiagnostics';
import {
  proveStepAnchorTable,
  writeExactWorkoutReadMetadata,
  type WorkoutReadMetadataWrite,
} from './workoutStepAnchorSql';

/** Cursor-only metadata preserves the chart generation policy but settles on
 * the same native database transport as all other writes. */
export function createProtectedDatabaseMetadataWrite({
  admission,
  native,
  nativeSettlement,
  epoch,
  openTransactions,
  markDirty,
  track,
}: {
  admission: ReturnType<typeof createDatabaseAdmission>;
  native: SqlDatabase;
  nativeSettlement: NativeSettledTransaction | undefined;
  epoch: ProtectedReadEpoch;
  openTransactions: Set<GuardedTransactionScope>;
  markDirty(scope: GuardedTransactionScope): void;
  track<T>(call: () => T, trace: undefined, metadataOnly: true): T;
}): (
  write: WorkoutReadMetadataWrite,
  current: () => boolean,
) => Promise<boolean> {
  const runMetadata = nativeSettlement ? admission.exclusive : admission.shared;
  return (write, current) =>
    runMetadata(async () => {
      if (!current() || epoch.detached || epoch.unsettledFailure)
        throw new Error('Step cursor owner unavailable.');
      let advanced: boolean | undefined;
      let ownerLost = false;
      let dispatched = false;
      let nativeTerminal = false;
      const scope = { dirty: false };
      const exact = () =>
        current() && !scope.dirty && !epoch.detached && !epoch.unsettledFailure;
      const revoked = new Error('HealthKit metadata owner expired.');
      await track(
        async () => {
          try {
            // Writer admission bars new readers while exact handles close before BEGIN.
            const draining = drainPhysicalReaders(epoch);
            if ((draining && !(await draining)) || !exact()) throw revoked;
            const work: Parameters<
              SqlDatabase['transaction']
            >[0] = async tx => {
              // Pinned op-sqlite serializes callbacks, not direct execute calls.
              openTransactions.add(scope);
              if (epoch.pending > epoch.pendingWorkoutMetadata)
                markDirty(scope);
              if (!current()) {
                ownerLost = true;
                return;
              }
              const supported = await proveStepAnchorTable(tx);
              if (!current() || epoch.detached || epoch.unsettledFailure) {
                ownerLost = true;
                return;
              }
              if (supported && !scope.dirty) {
                dispatched = true;
                advanced = await writeExactWorkoutReadMetadata(tx, write);
                // A backgrounded observer must not commit its cursor after losing ownership.
                if (!current()) throw revoked;
                if (!exact())
                  throw new Error('Step cursor transaction owner changed.');
                if (advanced) {
                  // The last ownership check and the commit are one synchronous
                  // boundary, even when transaction outcomes come from native.
                  tx.commit();
                }
              }
            };
            if (nativeSettlement) {
              const result = await nativeTransactionAttempt(
                nativeSettlement,
                work,
              );
              nativeTerminal = result.settlement !== 'unconfirmed';
              if (!result.completed) throw result.error;
            } else await native.transaction(work);
          } catch (failure) {
            // Without an exact successful native settlement no scoped witness survives.
            if (
              nativeSettlement
                ? !nativeTerminal && failure !== revoked
                : (dispatched && failure !== revoked) || scope.dirty
            ) {
              markSettlementFailure(epoch, 'writer_healthkit', scope.dirty);
              epoch.workoutMutation++;
            }
            throw failure;
          } finally {
            openTransactions.delete(scope);
            if (scope.dirty) epoch.dirtyTransactions--;
          }
        },
        undefined,
        true,
      );
      if (ownerLost || !current() || epoch.detached || epoch.unsettledFailure)
        throw new Error('Step cursor owner expired.');
      if (scope.dirty && advanced === undefined)
        throw new Error('Step cursor transaction became mixed.');
      if (advanced === false) throw new Error('The step cursor changed.');
      return advanced === true;
    });
}
