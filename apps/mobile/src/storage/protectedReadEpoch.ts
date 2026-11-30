import {
  createHealthKitWriterAdmission,
  sharedAsyncSqlMethods,
  synchronousSqlHooks,
} from './healthKitWriterAdmission';
import { markSettlementFailure } from './settlementFailureDiagnostics';
import {
  createGuardedRecordTransaction,
  createGuardedSqlQuery,
  type GuardedTransactionScope,
} from './guardedRecordTransaction';
import { registerHealthKitRecordConnection } from './ownedHealthKitRecordTransaction';
import {
  commitScopedHealthKitMetadata,
  type ScopedHealthKitCommitFailure,
} from './scopedHealthKitCommit';
import {
  dispatchGuardedMutation,
  type GuardedMutationBoundary,
} from './guardedMutationBoundary';
import {
  writeExactWorkoutReadMetadata,
  proveStepAnchorTable,
  registerStepAnchorConnection,
} from './workoutStepAnchorSql';
export { protectedSqlRead } from './guardedMutationBoundary';
import type { SqlDatabase } from '@orot/storage';
import {
  attachProtectedReadEpoch,
  drainPhysicalReaders,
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
  const admission = createHealthKitWriterAdmission();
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
  const query = createGuardedSqlQuery(track);
  const execute: SqlDatabase['execute'] = (sql, binds) =>
    admission.shared(() => query(sql, () => native.execute(sql, binds)));
  const transaction = createGuardedRecordTransaction({
    native,
    epoch,
    open: openTransactions,
    markDirty,
    notify: notifySettlement,
    track,
    query,
    deleteTrace,
  });
  const ordinaryTransaction: SqlDatabase['transaction'] = operation =>
    admission.shared(() => transaction(operation));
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
          admission.shared(() => track(() => value.apply(target, args)));
      if (typeof key === 'string' && synchronousSqlHooks.has(key))
        return (...args: unknown[]) =>
          admission.synchronous(() => value.apply(target, args));
      if (
        key === 'executeSync' ||
        key === 'executeAsync' ||
        key === 'executeRawAsync' ||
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
  registerHealthKitRecordConnection(proxy, (operation, current) =>
    admission.exclusive(() => transaction(operation, current)),
  );
  registerStepAnchorConnection(proxy, (write, current) =>
    admission.shared(async () => {
      if (!current() || epoch.detached || epoch.unsettledFailure)
        throw new Error('Step cursor owner unavailable.');
      let advanced: boolean | undefined;
      let ownerLost = false;
      let dispatched = false;
      let commitFailure: ScopedHealthKitCommitFailure | undefined;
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
            await native.transaction(async tx => {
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
                  commitFailure = commitScopedHealthKitMetadata(tx, exact);
                  if (commitFailure) throw commitFailure.original;
                }
              }
            });
          } catch (failure) {
            // Without an exact successful native settlement no scoped witness survives.
            const acknowledged =
              commitFailure?.rolledBack &&
              commitFailure.original === failure &&
              exact();
            if (
              (dispatched && failure !== revoked && !acknowledged) ||
              scope.dirty
            ) {
              markSettlementFailure(epoch, 'writer_healthkit', scope.dirty);
              epoch.workoutMutation++;
            }
            throw commitFailure ? commitFailure.original : failure;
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
    }),
  );
  return proxy;
}
