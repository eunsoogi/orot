import {
  reportHealthImportDiagnostic,
  type HealthImportStatusWriteBoundary,
} from '../healthkit/healthImportDiagnostic';
import type { SqlDatabase } from '@orot/storage';
import type { createDatabaseAdmission } from './databaseAdmission';
import type { GuardedTransactionScope } from './guardedRecordTransaction';
import {
  nativeTransactionAttempt,
  type NativeSettledTransaction,
} from './nativeTransactionSettlement';
import {
  drainPhysicalReaders,
  retireSettledRecentDisplay,
  type ProtectedReadEpoch,
} from './protectedReadLease';
import { observeRecentAggregateSyncCommit } from './recentAggregateSyncReceipt';
import { aroundSynchronousCommit } from './screenReadCommitGate';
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
  track<T>(
    call: () => T,
    trace: undefined,
    metadataOnly: true,
    owner: undefined,
    possibleAggregateReceipt: boolean,
  ): T;
}): (
  write: WorkoutReadMetadataWrite,
  current: () => boolean,
) => Promise<boolean> {
  const runMetadata = nativeSettlement ? admission.exclusive : admission.shared;
  return (write, current) =>
    runMetadata(async () => {
      // Only the aggregate status has a fixture diagnostic. Never emit SQL or errors.
      const reportStatusFailure = (
        boundary: HealthImportStatusWriteBoundary,
      ) => {
        if (write.kind === 'auto-sync-status')
          reportHealthImportDiagnostic(`status_write_${boundary}`);
      };
      if (!current() || epoch.detached || epoch.unsettledFailure) {
        reportStatusFailure('owner');
        throw new Error('Step cursor owner unavailable.');
      }
      // Native admission serializes exact status receipts on this primary.
      const statusOrder =
        nativeSettlement && write.kind === 'auto-sync-status'
          ? write.order
          : undefined;
      if (statusOrder?.superseded()) return true;
      let failureBoundary: HealthImportStatusWriteBoundary = 'reader_drain';
      let advanced: boolean | undefined;
      let ownerLost = false;
      let dispatched = false;
      let nativeTerminal = false;
      let commitRequested = false;
      const scope = { dirty: false };
      const exact = () =>
        current() && !scope.dirty && !epoch.detached && !epoch.unsettledFailure;
      // Only the closed aggregate status statement under a positive driver receipt
      // is eligible. Empty cursors and compatibility writers still retire paint.
      const possibleAggregateReceipt =
        Boolean(nativeSettlement) &&
        write.kind === 'auto-sync-status' &&
        Boolean(epoch.recentDisplayRetirements?.size);
      let credit = false;
      let seal: Awaited<ReturnType<typeof observeRecentAggregateSyncCommit>>;
      const revoked = new Error('HealthKit metadata owner expired.');
      await track(
        async () => {
          try {
            // Writer admission bars new readers while exact handles close before BEGIN.
            const draining = drainPhysicalReaders(epoch);
            if (draining && !(await draining)) throw revoked;
            failureBoundary = 'owner';
            if (!exact()) throw revoked;
            failureBoundary = 'settlement';
            const work: Parameters<
              SqlDatabase['transaction']
            >[0] = async tx => {
              // The official native SQLite owner serializes callbacks, not direct execute calls.
              openTransactions.add(scope);
              if (epoch.pending > epoch.pendingWorkoutMetadata)
                markDirty(scope);
              if (!current()) {
                ownerLost = true;
                return;
              }
              failureBoundary = 'schema';
              const supported = await proveStepAnchorTable(tx);
              failureBoundary = 'owner';
              if (!current() || epoch.detached || epoch.unsettledFailure) {
                ownerLost = true;
                return;
              }
              if (supported && !scope.dirty) {
                if (
                  possibleAggregateReceipt &&
                  write.kind === 'auto-sync-status'
                )
                  seal = await observeRecentAggregateSyncCommit(
                    tx,
                    write.status,
                  );
                if (!exact()) throw revoked;
                dispatched = true;
                failureBoundary = 'statement';
                advanced = await writeExactWorkoutReadMetadata(tx, write);
                failureBoundary = 'owner';
                // A backgrounded observer must not commit its cursor after losing ownership.
                if (!current()) throw revoked;
                if (!exact())
                  throw new Error('Step cursor transaction owner changed.');
                if (advanced) {
                  // The last ownership check and the commit are one synchronous
                  // boundary, even when transaction outcomes come from native.
                  failureBoundary = 'settlement';
                  // A running screen read is answered by the writer instead.
                  aroundSynchronousCommit(() => tx.commit());
                  commitRequested = true;
                }
              }
              failureBoundary = 'settlement';
            };
            if (nativeSettlement) {
              const result = await nativeTransactionAttempt(
                nativeSettlement,
                work,
              );
              nativeTerminal = result.settlement !== 'unconfirmed';
              // Record positive settlement even if this route retired after
              // commit: that cannot turn a committed newer row into a rollback.
              if (commitRequested && result.settlement === 'committed')
                statusOrder?.committed();
              if (!result.completed) throw result.error;
              if (
                write.kind === 'auto-sync-status' &&
                advanced &&
                result.settlement !== 'committed'
              )
                throw new Error('HealthKit status did not commit.');
              if (advanced && seal)
                credit = await seal(native, result.settlement, exact);
            } else await native.transaction(work);
          } catch (failure) {
            reportStatusFailure(failureBoundary);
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
            if (possibleAggregateReceipt) {
              if (credit)
                epoch.recentDisplayAggregateCredits =
                  (epoch.recentDisplayAggregateCredits ?? 0) + 1;
              else retireSettledRecentDisplay(epoch);
            }
            openTransactions.delete(scope);
            if (scope.dirty) epoch.dirtyTransactions--;
          }
        },
        undefined,
        true,
        undefined,
        possibleAggregateReceipt,
      );
      if (ownerLost || !current() || epoch.detached || epoch.unsettledFailure) {
        reportStatusFailure('owner');
        throw new Error('Step cursor owner expired.');
      }
      if (scope.dirty && advanced === undefined) {
        reportStatusFailure('owner');
        throw new Error('Step cursor transaction became mixed.');
      }
      if (advanced === false) throw new Error('The step cursor changed.');
      return advanced === true;
    });
}
