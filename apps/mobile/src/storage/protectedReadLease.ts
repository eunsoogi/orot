import { markSettlementFailure } from './settlementFailureDiagnostics';
import type { SqlDatabase } from '@orot/storage';
import { aliasStepAnchorConnection } from './workoutStepAnchorSql';
import { aliasDatabaseSections } from './exclusiveDatabaseSection';
import {
  beginDatabaseTrace,
  traceDisplayAdmission,
} from './databaseContentionTrace';
import {
  settleKnownIndependentRead,
  type ReadSettlement,
} from './independentReadSettlement';
export type ProtectedReadEpoch = {
  readonly ownerIdentity: object;
  active: number;
  mutation: number;
  /** Advances with `mutation`, except for writes of the local search index. */
  recordMutation: number;
  workoutMutation: number;
  pendingWorkoutMetadata: number;
  pending: number;
  dirtyTransactions: number;
  unsettledFailure?: boolean;
  detached?: boolean;
  settleListeners?: Set<() => void>;
  preDispatchRetirements?: Set<() => void>;
  recentDisplayRetirements?: Set<() => void>;
  recentDisplayRevision?: number;
  recentDisplayAggregateCredits?: number;
  physicalReaders?: Set<Promise<boolean>>;
};
/** Take the exact enrolled physical readers after writer admission is closed. */
export function drainPhysicalReaders(epoch: ProtectedReadEpoch) {
  const readers = epoch.physicalReaders;
  if (!readers?.size) return;
  return Promise.all(readers).then(closed => closed.every(Boolean));
}

/** Call only inside tracked mutation admission, which bars newly enrolled
 * readers. Existing readers must close their native handles before dispatch. */
export function afterPhysicalReadersClose<T>(
  epoch: ProtectedReadEpoch,
  dispatch: () => Promise<T>,
): Promise<T>;
export function afterPhysicalReadersClose<T>(
  epoch: ProtectedReadEpoch,
  dispatch: () => T,
): T | Promise<T>;
export function afterPhysicalReadersClose<T>(
  epoch: ProtectedReadEpoch,
  dispatch: () => T | Promise<T>,
): T | Promise<T> {
  const readers = drainPhysicalReaders(epoch);
  if (!readers) return dispatch();
  return readers.then(closed => {
    if (!closed) throw new Error('The enrolled database reader did not close.');
    return dispatch();
  });
}

const epochs = new WeakMap<SqlDatabase, ProtectedReadEpoch>();
export function attachProtectedReadEpoch(
  database: SqlDatabase,
  epoch: ProtectedReadEpoch,
) {
  epochs.set(database, epoch);
}
export function aliasProtectedReadEpoch(
  owner: SqlDatabase,
  facade: SqlDatabase,
) {
  const epoch = epochs.get(owner);
  if (epoch) epochs.set(facade, epoch);
  aliasStepAnchorConnection(owner, facade);
  aliasDatabaseSections(owner, facade);
}
export function independentReadMutation(owner: SqlDatabase) {
  const e = epochs.get(owner);
  if (
    e &&
    !e.detached &&
    !e.unsettledFailure &&
    !e.dirtyTransactions &&
    !e.pending
  )
    return e.mutation;
}
/** The settled revision of the records alone. A read may build the search index
 * from the records it was given; that is not a change of those records. */
export function settledRecordMutation(owner: SqlDatabase) {
  return independentReadMutation(owner) === undefined
    ? undefined
    : epochs.get(owner)?.recordMutation;
}
export function acquireProtectedReadEpoch(owner: SqlDatabase) {
  return acquireEpoch(owner, false);
}
/** A different native connection cannot see a dirty transaction until commit.
 * Same-connection protected algorithms keep their existing admission rules. */
export function acquireIndependentReadEpoch(owner: SqlDatabase) {
  return acquireEpoch(owner, true);
}
export function acquireWorkoutReadEpoch(owner: SqlDatabase) {
  return acquireEpoch(owner, true, true);
}
export function hasPendingWorkoutMetadata(owner: SqlDatabase) {
  return (epochs.get(owner)?.pendingWorkoutMetadata ?? 0) > 0;
}
/** A presentation receipt is distinct from the ordinary query/action epoch.
 * The credit is usable only when all native work has actually settled. */
export function acquireSettledRecentDisplayEpoch(owner: SqlDatabase) {
  const epoch = epochs.get(owner);
  if (
    !epoch ||
    epoch.pending ||
    epoch.dirtyTransactions ||
    epoch.detached ||
    epoch.unsettledFailure
  )
    return;
  const version = epoch.recentDisplayRevision;
  let active = true;
  const current = () =>
    active &&
    !epoch.detached &&
    !epoch.unsettledFailure &&
    !epoch.dirtyTransactions &&
    epoch.recentDisplayRevision === version;
  return {
    current,
    credit: () =>
      current() && !epoch.pending
        ? (epoch.recentDisplayAggregateCredits ?? 0)
        : undefined,
    beforeDispatch(retire: () => void) {
      if (!current()) return;
      const watchers = (epoch.recentDisplayRetirements ??= new Set());
      watchers.add(retire);
      return () => {
        watchers.delete(retire);
      };
    },
    dispose() {
      active = false;
    },
  };
}

export function retireSettledRecentDisplay(epoch: ProtectedReadEpoch) {
  epoch.recentDisplayRevision = (epoch.recentDisplayRevision ?? 0) + 1;
  const watchers = epoch.recentDisplayRetirements;
  epoch.recentDisplayRetirements = undefined;
  for (const retire of watchers ?? []) retire();
}

function acquireEpoch(
  owner: SqlDatabase,
  independent: boolean,
  workout = false,
) {
  const epoch = epochs.get(owner);
  if (
    !epoch ||
    epoch.detached ||
    epoch.pending !== 0 ||
    (independent && (epoch.dirtyTransactions !== 0 || epoch.unsettledFailure))
  ) {
    if (epoch && !epoch.detached) traceDisplayAdmission('refused');
    return;
  }
  epoch.active++;
  const mutation = () => (workout ? epoch.workoutMutation : epoch.mutation);
  const start = mutation();
  let active = true;
  const sameGeneration = () =>
    active &&
    !epoch.detached &&
    start === mutation() &&
    (!independent || !epoch.unsettledFailure);
  const current = () =>
    sameGeneration() && (!independent || epoch.dirtyTransactions === 0);
  return {
    current,
    // Waiting does not authorize a read. Recheck the exact original epoch after
    // settlement; any real mutation, detach or failed settlement still retires it.
    temporarilyBlocked: () =>
      workout && sameGeneration() && epoch.dirtyTransactions !== 0,
    beginPhysicalReader() {
      if (!independent || !current() || epoch.pending !== 0) return;
      const readers = (epoch.physicalReaders ??= new Set());
      let finish!: (closed: boolean) => void;
      const terminal = new Promise<boolean>(resolve => {
        finish = resolve;
      });
      readers.add(terminal);
      return (closed: boolean) => {
        if (!readers.has(terminal)) return;
        if (!closed) markSettlementFailure(epoch, 'reader_close');
        readers.delete(terminal);
        finish(closed);
      };
    },
    beforeDispatch(retire: () => void) {
      if (!independent || !current()) return;
      const listeners = (epoch.preDispatchRetirements ??= new Set());
      listeners.add(retire);
      return () => {
        listeners.delete(retire);
      };
    },
    dispose() {
      if (active) epoch.active--;
      active = false;
    },
  };
}
export function awaitIndependentReadSettlement(
  owner: SqlDatabase,
  timeoutMs: number | undefined,
  signal?: AbortSignal,
): Promise<boolean> {
  return readSettlement(
    owner,
    timeoutMs,
    signal,
    outcome => outcome === 'settled',
  );
}
export function awaitIndependentReadSettlementResult(
  owner: SqlDatabase,
  timeoutMs: number | undefined,
  signal?: AbortSignal,
) {
  return readSettlement(owner, timeoutMs, signal, outcome => outcome);
}
function readSettlement<R>(
  owner: SqlDatabase,
  timeoutMs: number | undefined,
  signal: AbortSignal | undefined,
  result: (outcome: ReadSettlement) => R,
) {
  const epoch = epochs.get(owner);
  if (!epoch) return Promise.resolve(result('owner_missing'));
  const span = beginDatabaseTrace('wait');
  if (!span)
    return settleKnownIndependentRead(epoch, timeoutMs, signal, result);
  span('started');
  return settleKnownIndependentRead(epoch, timeoutMs, signal, outcome => {
    span(outcome === 'settled' ? 'settled' : 'failed');
    return result(outcome);
  });
}
export function protectedDatabaseOwnerIdentity(
  owner: SqlDatabase,
): object | undefined {
  return epochs.get(owner)?.ownerIdentity;
}
