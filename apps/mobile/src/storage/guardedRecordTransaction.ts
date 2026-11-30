import { markSettlementFailure } from './settlementFailureDiagnostics';
import type { SqlDatabase, SqlResult } from '@orot/storage';
import {
  withOwnedMemoryDelete,
  manualHistoryMemoryDelete,
  protectedSqlRead,
  type GuardedMutationBoundary,
} from './guardedMutationBoundary';
import {
  drainPhysicalReaders,
  type ProtectedReadEpoch,
} from './protectedReadLease';
import {
  commitScopedHealthKitMetadata,
  type ScopedHealthKitCommitFailure,
} from './scopedHealthKitCommit';

export type GuardedTransactionScope = {
  dirty: boolean;
  foreign?: true;
  beforeWrite?: () => void | Promise<void>;
};
type Dependencies = {
  native: SqlDatabase;
  epoch: ProtectedReadEpoch;
  open: Set<GuardedTransactionScope>;
  markDirty(scope: GuardedTransactionScope): void;
  notify(): void;
  track<R>(
    call: () => R,
    trace?: GuardedMutationBoundary,
    metadataOnly?: boolean,
    owner?: GuardedTransactionScope,
  ): R;
  query(
    sql: string,
    call: () => Promise<SqlResult>,
    owner?: GuardedTransactionScope,
  ): Promise<SqlResult>;
  deleteTrace?: GuardedMutationBoundary | undefined;
};

/** A settlement receipt exists only for the separately bound stock typed
 * HealthKit writer. Arbitrary transaction callbacks preserve legacy denial. */
export function createGuardedRecordTransaction({
  native,
  epoch,
  open,
  markDirty,
  notify,
  track,
  query,
  deleteTrace,
}: Dependencies) {
  return async (
    operation: Parameters<SqlDatabase['transaction']>[0],
    stockCurrent?: () => boolean,
  ) => {
    if (
      stockCurrent &&
      (!stockCurrent() || epoch.detached || epoch.unsettledFailure)
    )
      throw new Error('HealthKit writer is unavailable.');
    const scope: GuardedTransactionScope = { dirty: false };
    let callbackFailure: { error: unknown } | undefined;
    let commitFailure: ScopedHealthKitCommitFailure | undefined;
    let controlAttempted = false;
    let accepting = true;
    const pending = new Set<Promise<SqlResult>>();
    let unsupported = false;
    const exactOwner = () =>
      stockCurrent?.() === true &&
      open.has(scope) &&
      !scope.foreign &&
      !epoch.detached &&
      !epoch.unsettledFailure;
    const exact = () => exactOwner() && pending.size === 0;
    if (stockCurrent)
      scope.beforeWrite = () => {
        const check = (drained: boolean) => {
          if (!drained || !exactOwner() || !accepting)
            throw new Error('HealthKit writer changed before dispatch.');
        };
        const readers = drainPhysicalReaders(epoch);
        return readers ? readers.then(check) : check(true);
      };
    try {
      await native.transaction(async tx => {
        open.add(scope);
        if (epoch.pending !== 0) {
          scope.foreign = true;
          markDirty(scope);
        }
        const control = (apply: () => ReturnType<typeof tx.commit>) => {
          controlAttempted = true;
          return track(apply);
        };
        try {
          if (stockCurrent && !exact())
            throw new Error('HealthKit writer is unavailable.');
          await withOwnedMemoryDelete(
            operation,
            {
              execute: stockCurrent
                ? async (sql, binds) => {
                    if (!accepting)
                      throw new Error('The HealthKit transaction ended.');
                    const submitted = query(
                      sql,
                      () => tx.execute(sql, binds),
                      scope,
                    );
                    pending.add(submitted);
                    try {
                      return await submitted;
                    } finally {
                      pending.delete(submitted);
                    }
                  }
                : (sql, binds) =>
                    query(sql, () => tx.execute(sql, binds), scope),
              commit: () => control(() => tx.commit()),
              rollback: () => control(() => tx.rollback()),
            },
            deleteTrace &&
              (id =>
                track(
                  () => tx.execute(manualHistoryMemoryDelete, [id]),
                  deleteTrace,
                )),
          );
          accepting = false;
          if (stockCurrent && scope.dirty) {
            if (!exact() || controlAttempted) {
              unsupported = true;
              throw new Error(
                'HealthKit writer changed during its transaction.',
              );
            }
            commitFailure = commitScopedHealthKitMetadata(tx, exact);
            if (commitFailure) throw commitFailure.original;
          }
        } catch (error) {
          accepting = false;
          if (pending.size) {
            // A queued escaped submission must not run after driver rollback.
            // Await only this closed set; the contaminated call stays denied.
            unsupported = true;
            await Promise.allSettled([...pending]);
          }
          if (!commitFailure) callbackFailure = { error };
          throw error;
        } finally {
          accepting = false;
        }
      });
    } catch (error) {
      const confirmed =
        commitFailure?.rolledBack &&
        commitFailure.original === error &&
        exact() &&
        !controlAttempted;
      const unsupportedStockFailure =
        stockCurrent && (scope.foreign || controlAttempted || unsupported);
      if (
        scope.dirty &&
        !confirmed &&
        (unsupportedStockFailure ||
          !callbackFailure ||
          callbackFailure.error !== error)
      )
        markSettlementFailure(
          epoch,
          stockCurrent ? 'writer_healthkit_records' : 'writer_generic',
        );
      throw commitFailure ? commitFailure.original : error;
    } finally {
      open.delete(scope);
      if (scope.dirty) epoch.dirtyTransactions--;
      notify();
    }
  };
}

export function createGuardedSqlQuery(
  track: Dependencies['track'],
): Dependencies['query'] {
  return (sql, call, owner) => {
    if (protectedSqlRead(sql)) return call();
    return track(
      () => {
        const ready = owner?.beforeWrite?.();
        return ready ? ready.then(call) : call();
      },
      undefined,
      false,
      owner,
    );
  };
}
