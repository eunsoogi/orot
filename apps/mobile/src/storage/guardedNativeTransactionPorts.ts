import type { SqlTransaction, SqlExecutor, SqlResult } from '@orot/storage';
import type { GuardedQueryDependencies } from './guardedSqlQuery';
import type { GuardedTransactionScope } from './guardedRecordTransaction';
import type { ProtectedReadEpoch } from './protectedReadLease';
import type { createNativeRollback } from './scopedNativeRollbackAccounting';
import { ownedTransactions } from './scopedMutationControl';
import { createScopedRagFtsPort, ownedScopedRagFtsPorts } from './scopedRagFts';
import { retireScopedCanonicalWriter } from './scopedCanonicalWriterAdmission';
import { aroundSynchronousCommit } from './screenReadCommitGate';

type Submit = (
  execute: (serial: number, alone: boolean) => Promise<SqlResult>,
) => Promise<SqlResult>;
/** Bind the original native transaction's existing settlement and TEMP ports. */
export function bindGuardedNativeTransactionPorts(input: {
  tx: SqlTransaction;
  executor: SqlTransaction;
  epoch: ProtectedReadEpoch;
  scope: GuardedTransactionScope;
  rollback: ReturnType<typeof createNativeRollback>;
  query: GuardedQueryDependencies['query'];
  submit: Submit;
  accepting(): boolean;
  pendingSize(): number;
  submission(): number;
  control(apply: () => SqlResult): SqlResult;
  runStatement(
    sql: string,
    bindings?: Parameters<SqlExecutor['execute']>[1],
    scopedSearchIndex?: true,
  ): Promise<SqlResult>;
}) {
  const {
    tx,
    executor,
    epoch,
    scope,
    rollback,
    query,
    submit,
    accepting,
    pendingSize,
    submission,
    control,
    runStatement,
  } = input;
  let commitStarted = false;
  const live = () => accepting() && !scope.foreign && !epoch.detached;
  const scopedFts = createScopedRagFtsPort(
    epoch.ownerIdentity,
    runStatement,
    sql => {
      rollback.invalidate();
      return query(sql, () => tx.execute(sql), scope, true);
    },
  );
  ownedScopedRagFtsPorts.set(executor, command =>
    submit((serial, alone) =>
      scopedFts(command, serial, () =>
        alone &&
        pendingSize() <= 1 &&
        live() &&
        !epoch.pending &&
        !epoch.unsettledFailure &&
        submission() === serial
          ? epoch.recordMutation
          : undefined,
      ),
    ),
  );
  ownedTransactions.set(executor, {
    owner: epoch.ownerIdentity,
    writerIdentityKey: executor,
    readEpoch: () => (live() && !epoch.pending ? epoch.mutation : undefined),
    recordEpoch: () =>
      live() && !epoch.pending && !epoch.unsettledFailure
        ? epoch.recordMutation
        : undefined,
    scopedControl: (sql, parameters) =>
      submit(() => {
        rollback.invalidate();
        return query(sql, () => tx.execute(sql, parameters), scope, true);
      }),
    commit(requireCurrent) {
      if (!live() || epoch.pending || commitStarted)
        throw new Error('The database transaction cannot be sealed.');
      rollback.prepareCommit(epoch.mutation);
      return control(() => {
        if (!live() || pendingSize() || commitStarted)
          throw new Error('The database transaction cannot be sealed.');
        return aroundSynchronousCommit(() => {
          requireCurrent();
          commitStarted = true;
          rollback.nativeCommit();
          return tx.commit();
        });
      });
    },
  });
}
export function retireGuardedNativeTransactionPorts(executor: SqlExecutor) {
  ownedScopedRagFtsPorts.delete(executor);
  retireScopedCanonicalWriter(executor);
  ownedTransactions.delete(executor);
}
