import type { CopyEncryptedTo } from './officialDatabaseFacade';
import { createGuardedSqlQuery } from './guardedSqlQuery';
import { observeScopedMutationControl } from './scopedMutationControl';
import type { NativeSettledTransaction } from './nativeTransactionSettlement';
import { createProtectedDatabaseMetadataWrite } from './protectedDatabaseMetadataWrite';
import {
  createDatabaseAdmission,
  sharedAsyncSqlMethods,
  synchronousSqlHooks,
} from './databaseAdmission';
import { commitAfterScreenReads } from './screenReadCommitGate';
import {
  createGuardedRecordTransaction,
  type GuardedTransactionScope,
} from './guardedRecordTransaction';
import { dispatchGuardedMutation, type GuardedMutationBoundary } from './guardedMutationBoundary';
import { registerStepAnchorConnection } from './workoutStepAnchorSql';
import {
  registerExclusiveDatabaseSection,
  registerSharedDatabaseReadSection,
  runDatabaseSection,
} from './exclusiveDatabaseSection';
import {
  beginDatabaseTrace,
  traceDisplayAdmission,
  type DatabaseTraceSpan,
} from './databaseContentionTrace';
import { protectedSqlRead as isReadStatement } from './guardedMutationBoundary';
export { protectedSqlRead } from './guardedMutationBoundary';
import type { SqlDatabase } from '@orot/storage';
import {
  afterPhysicalReadersClose,
  attachProtectedReadEpoch,
  retireSettledRecentDisplay,
  type ProtectedReadEpoch,
} from './protectedReadLease';
export {
  acquireIndependentReadEpoch,
  acquireProtectedReadEpoch,
  acquireWorkoutReadEpoch,
  aliasProtectedReadEpoch,
  awaitIndependentReadSettlement,
  awaitIndependentReadSettlementResult,
  hasPendingWorkoutMetadata,
  independentReadMutation,
  protectedDatabaseOwnerIdentity,
  settledRecordMutation,
} from './protectedReadLease';
function settleTrace<T>(span: DatabaseTraceSpan, work: Promise<T>) {
  return work.then(
    (value) => {
      span('settled');
      return value;
    },
    (error) => {
      span('failed');
      throw error;
    },
  );
}

/** Only secure production open or real SQLite test setup authorizes this gateway.
 * Any possible mutation/control that enters during a witness invalidates before dispatch. */
export function guardedNativeDatabase<T extends SqlDatabase>(
  native: T,
  deleteTrace?: GuardedMutationBoundary,
  nativeSettlement?: NativeSettledTransaction,
): T {
  const epoch: ProtectedReadEpoch = {
    ownerIdentity: {},
    active: 0,
    mutation: 0,
    recordMutation: 0,
    workoutMutation: 0,
    pendingWorkoutMetadata: 0,
    pending: 0,
    dirtyTransactions: 0,
  };
  const admission = createDatabaseAdmission();
  const openTransactions = new Set<GuardedTransactionScope>();
  const markDirty = (scope: { dirty: boolean }) => {
    if (scope.dirty) return;
    scope.dirty = true;
    epoch.dirtyTransactions++;
  };
  const notifySettlement = () => {
    if (epoch.pending === 0 && epoch.dirtyTransactions === 0)
      epoch.settleListeners?.forEach((listener) => listener());
  };
  const track = <R>(
    call: () => R,
    trace?: GuardedMutationBoundary,
    metadataOnly = false,
    owner?: GuardedTransactionScope,
    possibleAggregateReceipt = false,
    searchIndexOnly = false,
    scopedStatement?: string | null,
  ): R => {
    observeScopedMutationControl(epoch.ownerIdentity, scopedStatement);
    const advance = () => {
      epoch.mutation++;
      if (!searchIndexOnly) epoch.recordMutation++;
    };
    // Direct execute shares the native connection with tx.execute. Either can
    // make an admitted callback dirty, and the native owner commits after it returns.
    if (metadataOnly) epoch.pendingWorkoutMetadata++;
    else {
      // Each live display admission is retired by this mutation tick.
      for (let i = 0; i < epoch.active; i++) traceDisplayAdmission('retired');
      for (const transaction of openTransactions) {
        if (owner !== transaction) transaction.foreign = true;
        markDirty(transaction);
      }
      epoch.workoutMutation++;
    }
    advance();
    epoch.pending++;
    const finish = () => {
      if (metadataOnly) epoch.pendingWorkoutMetadata--;
      else epoch.workoutMutation++;
      epoch.pending--;
      advance();
      notifySettlement();
    };
    try {
      if (!possibleAggregateReceipt) retireSettledRecentDisplay(epoch);
      const result = dispatchGuardedMutation(epoch.preDispatchRetirements, call, trace);
      if (result && typeof (result as unknown as PromiseLike<unknown>).then === 'function')
        return Promise.resolve(result).finally(finish) as R;
      finish();
      return result;
    } catch (error) {
      finish();
      throw error;
    }
  };
  const query = createGuardedSqlQuery(track, epoch);
  const execute: SqlDatabase['execute'] = (sql, binds) => {
    const span = beginDatabaseTrace(isReadStatement(sql) ? 'read' : 'write');
    if (!span) return admission.shared(() => query(sql, () => native.execute(sql, binds)));
    return settleTrace(
      span,
      admission.shared(() => {
        span('started');
        return query(sql, () => native.execute(sql, binds));
      }),
    );
  };
  const transaction = createGuardedRecordTransaction({
    native,
    ...(nativeSettlement && { nativeSettlement }),
    epoch,
    open: openTransactions,
    markDirty,
    notify: notifySettlement,
    track,
    query,
    deleteTrace,
  });
  const ordinaryTransaction: SqlDatabase['transaction'] = (operation) => {
    // Queued until the callback is admitted; settled after native settlement.
    const span = beginDatabaseTrace('transaction');
    const run = () => transaction(operation, span);
    const scheduled = nativeSettlement ? admission.exclusive(run) : admission.shared(run);
    return span ? settleTrace(span, scheduled) : scheduled;
  };
  const proxy = new Proxy(native, {
    get(target, key) {
      if (key === 'execute') return execute;
      if (key === 'transaction') return ordinaryTransaction;
      const value = Reflect.get(target, key, target);
      if (typeof value !== 'function') return value;
      if (key === 'prepareStatement')
        return (...args: unknown[]) =>
          admission.synchronous(() => {
            // An admitted prepared handle can outlive future dispatch.
            epoch.detached = true;
            return track(() => value.apply(target, args));
          });
      if (typeof key === 'string' && sharedAsyncSqlMethods.has(key))
        return (...args: unknown[]) =>
          admission.shared(() =>
            track(() =>
              afterPhysicalReadersClose(epoch, () =>
                // These may write outside a transaction, which commits.
                commitAfterScreenReads(async () => value.apply(target, args)),
              ),
            ),
          );
      if (typeof key === 'string' && synchronousSqlHooks.has(key))
        return (...args: unknown[]) => admission.synchronous(() => value.apply(target, args));
      if (
        key === 'executeSync' ||
        key === 'executeRawSync' ||
        key === 'reactiveExecute' ||
        key === 'setReservedBytes' ||
        key === 'interrupt' ||
        key === 'attach' ||
        key === 'detach' ||
        key === 'loadExtension' ||
        key === 'sync' ||
        key === 'close' ||
        key === 'delete'
      )
        return (...args: unknown[]) =>
          admission.synchronous(() => track(() => value.apply(target, args)));
      return (...args: unknown[]) => admission.synchronous(() => value.apply(target, args));
    },
  });
  attachProtectedReadEpoch(proxy, epoch);
  // Reuse the original statement guard within an already admitted section.
  const executeScoped: SqlDatabase['execute'] = (sql, binds) =>
    query(sql, () => native.execute(sql, binds));
  const copy = Reflect.get(native, 'copyEncryptedTo') as CopyEncryptedTo | undefined;
  registerExclusiveDatabaseSection(proxy, (work) =>
    admission.exclusive(() =>
      runDatabaseSection(
        work,
        executeScoped,
        false,
        typeof copy === 'function' ? (target) => copy.call(native, target) : undefined,
      ),
    ),
  );
  registerSharedDatabaseReadSection(proxy, (work) =>
    admission.shared(() => runDatabaseSection(work, executeScoped, true)),
  );
  registerStepAnchorConnection(
    proxy,
    createProtectedDatabaseMetadataWrite({
      admission,
      native,
      nativeSettlement,
      epoch,
      openTransactions,
      markDirty,
      track,
    }),
  );
  return proxy;
}
