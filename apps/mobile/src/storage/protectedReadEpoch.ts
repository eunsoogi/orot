import type { NativeSettledTransaction } from './nativeTransactionSettlement';
import { createProtectedDatabaseMetadataWrite } from './protectedDatabaseMetadataWrite';
import {
  createDatabaseAdmission,
  sharedAsyncSqlMethods,
  synchronousSqlHooks,
} from './databaseAdmission';
import {
  createGuardedRecordTransaction,
  createGuardedSqlQuery,
  type GuardedTransactionScope,
} from './guardedRecordTransaction';
import {
  dispatchGuardedMutation,
  type GuardedMutationBoundary,
} from './guardedMutationBoundary';
import { registerStepAnchorConnection } from './workoutStepAnchorSql';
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
} from './protectedReadLease';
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
      epoch.settleListeners?.forEach(listener => listener());
  };
  const track = <R>(
    call: () => R,
    trace?: GuardedMutationBoundary,
    metadataOnly = false,
    owner?: GuardedTransactionScope,
    possibleAggregateReceipt = false,
  ): R => {
    // Direct execute shares the native connection with tx.execute. Either can
    // make an admitted callback dirty, and op-sqlite commits after it returns.
    if (metadataOnly) epoch.pendingWorkoutMetadata++;
    else {
      for (const transaction of openTransactions) {
        if (owner !== transaction) transaction.foreign = true;
        markDirty(transaction);
      }
      epoch.workoutMutation++;
    }
    epoch.mutation++;
    epoch.pending++;
    const finish = () => {
      if (metadataOnly) epoch.pendingWorkoutMetadata--;
      else epoch.workoutMutation++;
      epoch.pending--;
      epoch.mutation++;
      notifySettlement();
    };
    try {
      if (!possibleAggregateReceipt) retireSettledRecentDisplay(epoch);
      const result = dispatchGuardedMutation(
        epoch.preDispatchRetirements,
        call,
        trace,
      );
      if (
        result &&
        typeof (result as unknown as PromiseLike<unknown>).then === 'function'
      )
        return Promise.resolve(result).finally(finish) as R;
      finish();
      return result;
    } catch (error) {
      finish();
      throw error;
    }
  };
  const query = createGuardedSqlQuery(track, epoch);
  const execute: SqlDatabase['execute'] = (sql, binds) =>
    admission.shared(() => query(sql, () => native.execute(sql, binds)));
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
  const ordinaryTransaction: SqlDatabase['transaction'] = operation =>
    nativeSettlement
      ? admission.exclusive(() => transaction(operation))
      : admission.shared(() => transaction(operation));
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
              afterPhysicalReadersClose(epoch, () => value.apply(target, args)),
            ),
          );
      if (typeof key === 'string' && synchronousSqlHooks.has(key))
        return (...args: unknown[]) =>
          admission.synchronous(() => value.apply(target, args));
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
      return (...args: unknown[]) =>
        admission.synchronous(() => value.apply(target, args));
    },
  });
  attachProtectedReadEpoch(proxy, epoch);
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
