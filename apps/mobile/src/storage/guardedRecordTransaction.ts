import type { SqlDatabase, SqlExecutor, SqlResult } from '@orot/storage';
import {
  withOwnedMemoryDelete,
  manualHistoryMemoryDelete,
  protectedSqlRead,
  type GuardedMutationBoundary,
} from './guardedMutationBoundary';
import {
  nativeTransactionAttempt,
  type NativeSettledTransaction,
} from './nativeTransactionSettlement';
import {
  afterPhysicalReadersClose,
  type ProtectedReadEpoch,
} from './protectedReadLease';
import {
  clearSettlementFailure,
  markSettlementFailure,
} from './settlementFailureDiagnostics';
import {
  aroundSynchronousCommit,
  commitAfterScreenReads,
  pauseScreenReadsForCommit,
} from './screenReadCommitGate';
import {
  traceDatabaseWork,
  type DatabaseTraceSpan,
} from './databaseContentionTrace';

export type GuardedTransactionScope = { dirty: boolean; foreign?: true };
type OwnedTransaction = {
  readEpoch: () => number | undefined;
  commit: (requireCurrent: () => void) => SqlResult;
};
const ownedTransactions = new WeakMap<SqlExecutor, OwnedTransaction>();

/** Only a live native-owned transaction can seal a final read proof. */
export function ownedTransactionReadEpoch(tx: SqlExecutor) {
  return ownedTransactions.get(tx)?.readEpoch();
}

/** A last-action fence must use this callback's exact native settlement port,
 * not an arbitrary executor or the driver's implicit post-callback COMMIT. */
export function ownedTransactionCommit(tx: SqlExecutor | undefined) {
  return tx && ownedTransactions.get(tx)?.commit;
}

/** Lends the existing native owner only for the diagnostic callback. */
export async function withObservedTransactionOwner<T>(
  tx: SqlExecutor,
  observed: SqlExecutor,
  operation: () => Promise<T>,
): Promise<T> {
  const owner = ownedTransactions.get(tx);
  if (!owner || ownedTransactions.has(observed)) return operation();
  let active = true;
  const expired = 'The observed transaction ended.';
  ownedTransactions.set(observed, {
    readEpoch: () => (active ? owner.readEpoch() : undefined),
    commit(requireCurrent) {
      if (!active) throw new Error(expired);
      return owner.commit(() => {
        if (!active) throw new Error(expired);
        requireCurrent();
      });
    },
  });
  try {
    return await operation();
  } finally {
    active = false;
    ownedTransactions.delete(observed);
  }
}

type Dependencies = {
  native: SqlDatabase;
  nativeSettlement?: NativeSettledTransaction;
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

/** The product uses native settlement for every caller, independent of what
 * the callback writes. Legacy adapters have no positive native receipt. */
export function createGuardedRecordTransaction({
  native,
  nativeSettlement,
  epoch,
  open,
  markDirty,
  notify,
  track,
  query,
  deleteTrace,
}: Dependencies): (
  operation: Parameters<SqlDatabase['transaction']>[0],
  trace?: DatabaseTraceSpan & { readonly id: number },
) => Promise<void> {
  return async (operation, trace) => {
    const scope: GuardedTransactionScope = { dirty: false };
    let completedNatively = false;
    let callbackFailure: { error: unknown } | undefined;
    let accepting = true;
    let finished = false;
    let reopenScreenReads: (() => void) | undefined;
    const pending = new Set<Promise<SqlResult>>();
    const submit = async (execute: () => Promise<SqlResult>) => {
      if (!accepting) throw new Error('The database transaction ended.');
      const task = execute();
      pending.add(task);
      try {
        return await task;
      } finally {
        pending.delete(task);
      }
    };
    const work: Parameters<SqlDatabase['transaction']>[0] = async tx => {
      trace?.('started');
      open.add(scope);
      if (epoch.pending !== 0) {
        scope.foreign = true;
        markDirty(scope);
      }
      const control = (apply: () => ReturnType<typeof tx.commit>) => {
        if (!accepting || pending.size)
          throw new Error('A database statement is still pending.');
        finished = true;
        return track(apply, undefined, false, scope);
      };
      const executor = {
        execute: (
          sql: string,
          bindings?: Parameters<SqlExecutor['execute']>[1],
        ) =>
          submit(() => {
            const run = () =>
              query(sql, () => tx.execute(sql, bindings), scope);
            // Statement timing is correlated to this transaction's trace ID.
            return trace
              ? traceDatabaseWork(
                  protectedSqlRead(sql) ? 'read' : 'write',
                  run,
                  trace.id,
                )
              : run();
          }),
        // A synchronous COMMIT cannot wait for a running screen read.
        commit: () => control(() => aroundSynchronousCommit(() => tx.commit())),
        rollback: () => control(() => tx.rollback()),
      };
      if (nativeSettlement) {
        let commitStarted = false;
        const live = () => accepting && !scope.foreign && !epoch.detached;
        ownedTransactions.set(executor, {
          readEpoch: () =>
            live() && !epoch.pending ? epoch.mutation : undefined,
          commit(requireCurrent) {
            if (!live() || epoch.pending || commitStarted)
              throw new Error('The database transaction cannot be sealed.');
            return control(() => {
              // Protected dispatch can retire readers synchronously. Recheck
              // the user action inside the last native control, not before it.
              if (!live() || pending.size || commitStarted)
                throw new Error('The database transaction cannot be sealed.');
              requireCurrent();
              commitStarted = true;
              return tx.commit();
            });
          },
        });
      }
      try {
        await withOwnedMemoryDelete(
          operation,
          executor,
          deleteTrace &&
            (id =>
              submit(() =>
                track(
                  () =>
                    afterPhysicalReadersClose(epoch, () =>
                      tx.execute(manualHistoryMemoryDelete, [id]),
                    ),
                  deleteTrace,
                  false,
                  scope,
                ),
              )),
        );
        if (pending.size)
          throw new Error('A database statement escaped its transaction.');
        // The driver commits right after this callback: screen reads pause
        // from here until the transaction settles (#4065).
        if (!finished) {
          const gate = pauseScreenReadsForCommit();
          reopenScreenReads = gate.reopen;
          if (gate.running) await gate.running;
        }
      } catch (error) {
        accepting = false;
        if (pending.size) await Promise.allSettled([...pending]);
        callbackFailure = { error };
        throw error;
      } finally {
        ownedTransactions.delete(executor);
        accepting = false;
      }
    };
    let committedExactly = false;
    try {
      if (nativeSettlement) {
        const result = await nativeTransactionAttempt(nativeSettlement, work);
        completedNatively = result.settlement !== 'unconfirmed';
        if (!result.completed) throw result.error;
        committedExactly = result.settlement === 'committed';
      } else {
        await native.transaction(work);
        committedExactly = true;
      }
      // Only this connection's own exact commit proves it settled (#3150).
      committedExactly &&= !scope.foreign;
    } catch (error) {
      if (
        nativeSettlement
          ? !completedNatively
          : scope.dirty && (!callbackFailure || callbackFailure.error !== error)
      )
        markSettlementFailure(epoch, 'writer_generic');
      throw error;
    } finally {
      reopenScreenReads?.();
      open.delete(scope);
      if (scope.dirty) epoch.dirtyTransactions--;
      if (committedExactly && open.size === 0) clearSettlementFailure(epoch);
      notify();
    }
  };
}

export function createGuardedSqlQuery(
  track: Dependencies['track'],
  epoch: ProtectedReadEpoch,
): Dependencies['query'] {
  return (sql, call, owner) => {
    if (protectedSqlRead(sql)) return call();
    return track(
      () =>
        afterPhysicalReadersClose(epoch, () =>
          // Outside a transaction a write commits when it ends.
          owner ? call() : commitAfterScreenReads(call),
        ),
      undefined,
      false,
      owner,
    );
  };
}
