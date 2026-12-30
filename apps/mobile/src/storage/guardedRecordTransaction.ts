import type { GuardedQueryDependencies } from './guardedSqlQuery';
import { runOwnedCanonicalWriterStatement } from './scopedCanonicalWriterEvents';
import { createNativeRollback } from './scopedNativeRollbackAccounting';
import {
  bindGuardedNativeTransactionPorts,
  retireGuardedNativeTransactionPorts,
} from './guardedNativeTransactionPorts';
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
  pauseScreenReadsForCommit,
} from './screenReadCommitGate';
import {
  traceDatabaseWork,
  type DatabaseTraceSpan,
} from './databaseContentionTrace';
export type GuardedTransactionScope = { dirty: boolean; foreign?: true };
export {
  ownedTransactionReadEpoch,
  ownedTransactionCommit,
  withObservedTransactionOwner,
} from './scopedMutationControl';
type Dependencies = GuardedQueryDependencies & {
  native: SqlDatabase;
  nativeSettlement?: NativeSettledTransaction;
  epoch: ProtectedReadEpoch;
  open: Set<GuardedTransactionScope>;
  markDirty(scope: GuardedTransactionScope): void;
  notify(): void;
  deleteTrace?: GuardedMutationBoundary | undefined;
};
/** Every native caller uses settlement; legacy adapters supply no positive receipt. */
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
    let submission = 0;
    const rollback = createNativeRollback(epoch, scope, native, query);
    const submit = async (
      execute: (serial: number, alone: boolean) => Promise<SqlResult>,
    ) => {
      if (!accepting) throw new Error('The database transaction ended.');
      const dispatch = execute.bind(null, ++submission, pending.size === 0);
      const task = rollback.dispatch(dispatch);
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
        return track(apply, undefined, false, scope, false, false, null);
      };
      // Keep statement timing correlated to this native transaction and let
      // the exact rollback receipt account for committed/retired mutations.
      const runStatement = (
        sql: string,
        bindings?: Parameters<SqlExecutor['execute']>[1],
        scopedSearchIndex?: true,
      ) => {
        const run = () =>
          rollback.statement(
            tx,
            sql,
            bindings,
            scopedSearchIndex,
            !!nativeSettlement,
          );
        return trace
          ? traceDatabaseWork(
              protectedSqlRead(sql) ? 'read' : 'write',
              run,
              trace.id,
            )
          : run();
      };
      const executor = {
        execute: (
          sql: string,
          bindings?: Parameters<SqlExecutor['execute']>[1],
        ) =>
          submit((serial, alone) =>
            runCanonicalStatement(sql, bindings, serial, alone),
          ),
        commit: () => control(() => aroundSynchronousCommit(() => tx.commit())),
        rollback: () => control(() => tx.rollback()),
      };
      const runCanonicalStatement = (
        sql: string,
        bindings: Parameters<SqlExecutor['execute']>[1],
        serial: number,
        alone: boolean,
      ) => {
        const current = () =>
          alone &&
          accepting &&
          !finished &&
          !scope.foreign &&
          !epoch.detached &&
          !epoch.pending &&
          !epoch.unsettledFailure &&
          submission === serial &&
          pending.size <= 1;
        return runOwnedCanonicalWriterStatement({
          executor,
          sql,
          bindings,
          current,
          statement: () => runStatement(sql, bindings),
          read: (metadata, parameters) => tx.execute(metadata, parameters),
          control: (metadata, parameters) =>
            query(
              metadata,
              () => tx.execute(metadata, parameters),
              scope,
              true,
            ),
        });
      };
      if (nativeSettlement)
        bindGuardedNativeTransactionPorts({
          tx,
          executor,
          epoch,
          scope,
          rollback,
          query,
          submit,
          accepting: () => accepting,
          pendingSize: () => pending.size,
          submission: () => submission,
          control,
          runStatement,
        });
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
                  false,
                  false,
                  manualHistoryMemoryDelete,
                ),
              )),
        );
        if (pending.size)
          throw new Error('A database statement escaped its transaction.');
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
        retireGuardedNativeTransactionPorts(executor);
        accepting = false;
      }
    };
    let committedExactly = false;
    try {
      if (nativeSettlement) {
        const result = await nativeTransactionAttempt(nativeSettlement, work);
        completedNatively = result.settlement !== 'unconfirmed';
        const credit = rollback.settle(result.settlement);
        if (credit) await credit;
        if (!result.completed) throw result.error;
        committedExactly = result.settlement === 'committed';
      } else {
        await native.transaction(work);
        committedExactly = true;
      }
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
