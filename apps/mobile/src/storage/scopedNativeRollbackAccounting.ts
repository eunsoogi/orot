import type { SqlDatabase, SqlExecutor, SqlValue } from '@orot/storage';
import type { ProtectedReadEpoch } from './protectedReadLease';
import type { GuardedTransactionScope } from './guardedRecordTransaction';
import type { GuardedQueryDependencies } from './guardedSqlQuery';
import {
  ownedScopedRecordEpoch,
  ownedTransactionReadEpoch,
  sameCounter,
  scopedMutationControlVersion,
} from './scopedMutationControl';
import {
  accounting,
  sameMainAndAccounting,
  type FtsAccounting,
} from './scopedRagFtsAccounting';
import { hasMemoryOnlyTempStore } from './memoryOnlyTempStore';

const active = new WeakMap<object, number>();
const credits = new WeakMap<object, number>();
const scopedRollbackCredit = (owner: object) => credits.get(owner) ?? 0;

/** This is a routing hint only; the actual TEMP receipt is always sampled. */
export function registerScopedRollbackWitness(owner: object) {
  active.set(owner, (active.get(owner) ?? 0) + 1);
  return {
    initialCredit: scopedRollbackCredit(owner),
    release() {
      const count = active.get(owner) ?? 0;
      if (count > 1) active.set(owner, count - 1);
      else active.delete(owner);
    },
  };
}

export function matchesScopedRollback(
  owner: object,
  initial: FtsAccounting,
  now: FtsAccounting,
  initialCredit: number,
) {
  const credit = scopedRollbackCredit(owner) - initialCredit;
  const delta = now.local - initial.local - credit;
  return (
    sameCounter(credit) &&
    sameCounter(delta) &&
    delta === now.accounted - initial.accounted
  );
}

type Sample = {
  value: FtsAccounting;
  epoch: number;
  control: number;
};
const attempts = new WeakMap<object, (sample: Sample) => void>();

/** Only the actual successful borrowed native scope check supplies this sample.
 * Observed executors still refer to their exact registered native owner. */
export function rememberScopedRollbackSample(
  tx: SqlExecutor,
  owner: object,
  value: FtsAccounting,
  recordEpoch: number,
) {
  const epoch = ownedTransactionReadEpoch(tx);
  if (epoch !== undefined && ownedScopedRecordEpoch(tx, owner) === recordEpoch)
    attempts.get(owner)?.({
      value,
      epoch,
      control: scopedMutationControlVersion(owner),
    });
}

/** A native explicit final seal may have counted physical row changes even
 * when the native COMMIT rejects and the driver positively rolls them back.
 * Preserve only that exact accounted interval; ordinary callback failures,
 * unknown settlement, unsupported controls and external writes remain strict. */
export function createNativeRollback(
  epoch: ProtectedReadEpoch,
  scope: GuardedTransactionScope,
  native: SqlDatabase,
  query: GuardedQueryDependencies['query'],
) {
  const owner = epoch.ownerIdentity;
  const current = () =>
    !scope.foreign &&
    !epoch.detached &&
    !epoch.pending &&
    !epoch.unsettledFailure;
  const read: SqlExecutor = {
    execute: (sql, bindings) =>
      query(sql, () => native.execute(sql, bindings), scope),
  };
  let initial: FtsAccounting | undefined;
  let baselineControl: number | undefined;
  let latest: Sample | undefined;
  let sealed: Sample | undefined;
  let nativeAttempted = false;
  const remember = (value: Sample) => {
    latest = value;
  };
  const invalidate = () => {
    latest = undefined;
  };
  let sampled = false;
  let waiting: Array<() => void> | undefined;
  function dispatch<T>(work: () => Promise<T>): Promise<T> {
    const queued = waiting;
    if (!queued) return work();
    return new Promise<T>((resolve, reject) => {
      queued.push(() => {
        try {
          work().then(resolve, reject);
        } catch (error) {
          reject(error);
        }
      });
    });
  }
  const begin = async (tx: SqlExecutor) => {
    if (!current() || attempts.has(owner)) return;
    try {
      const control = scopedMutationControlVersion(owner);
      if (!(await hasMemoryOnlyTempStore(tx))) return;
      const sample = await accounting(tx);
      if (
        !sample ||
        !current() ||
        scopedMutationControlVersion(owner) !== control
      )
        return;
      initial = sample;
      baselineControl = control;
      attempts.set(owner, remember);
    } catch {
      // Extra metadata authority is optional, never a new writer failure.
    }
  };
  return {
    dispatch,
    /** Ordinary reads and stock FTS retain their original submission timing.
     * Only the initial ordinary write can need a rollback interval sample. */
    statement(
      transaction: SqlExecutor,
      sql: string,
      bindings: SqlValue[] | undefined,
      scopedSearchIndex: true | undefined,
      nativeOwned: boolean,
    ) {
      const run = () =>
        query(
          sql,
          () => transaction.execute(sql, bindings),
          scope,
          false,
          scopedSearchIndex,
        );
      if (
        !nativeOwned ||
        scopedSearchIndex ||
        sampled ||
        !active.has(owner) ||
        !/^\s*(?:INSERT|UPDATE|DELETE)\b/i.test(sql)
      )
        return run();
      sampled = true;
      const metadataReader: SqlExecutor = {
        execute: (statement, parameters) =>
          query(
            statement,
            () => transaction.execute(statement, parameters),
            scope,
          ),
      };
      const queued: Array<() => void> = [];
      waiting = queued;
      const first = () => {
        try {
          return run();
        } finally {
          // Dispatch in original submission order, not completion order.
          for (const start of queued) start();
          waiting = undefined;
        }
      };
      return begin(metadataReader).then(first, first);
    },
    invalidate,
    prepareCommit(mutationEpoch: number) {
      const before = initial;
      const end = latest;
      if (
        !before ||
        !end ||
        !current() ||
        end.epoch !== mutationEpoch ||
        end.control !== baselineControl ||
        scopedMutationControlVersion(owner) !== baselineControl ||
        end.value.schema !== before.schema ||
        end.value.data !== before.data ||
        !sameCounter(end.value.local - before.local) ||
        end.value.local - before.local !==
          end.value.accounted - before.accounted
      )
        return;
      sealed = end;
    },
    nativeCommit() {
      nativeAttempted =
        !!sealed && sealed.control === scopedMutationControlVersion(owner);
    },
    settle(settlement: string) {
      if (attempts.get(owner) === remember) attempts.delete(owner);
      const before = initial;
      const end = sealed;
      if (
        settlement !== 'rolled_back' ||
        !nativeAttempted ||
        !before ||
        !end ||
        !current() ||
        scopedMutationControlVersion(owner) !== baselineControl
      )
        return;
      return (async () => {
        try {
          if (!(await hasMemoryOnlyTempStore(read))) return;
          const actual = await accounting(read);
          const total =
            scopedRollbackCredit(owner) + end.value.local - before.local;
          if (
            actual &&
            current() &&
            scopedMutationControlVersion(owner) === baselineControl &&
            sameMainAndAccounting(actual, before) &&
            actual.local === end.value.local &&
            sameCounter(total)
          )
            credits.set(owner, total);
        } catch {
          // Original error and strict scope failure remain unchanged.
        }
      })();
    },
  };
}
