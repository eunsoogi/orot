import type { SqlResult } from '@orot/storage';
import {
  protectedSqlRead,
  type GuardedMutationBoundary,
} from './guardedMutationBoundary';
import {
  afterPhysicalReadersClose,
  type ProtectedReadEpoch,
} from './protectedReadLease';
import { commitAfterScreenReads } from './screenReadCommitGate';
import type { GuardedTransactionScope } from './guardedRecordTransaction';
import { writesOnlySearchIndex } from './searchIndexStatement';

export type GuardedQueryDependencies = {
  track<R>(
    call: () => R,
    trace?: GuardedMutationBoundary,
    metadataOnly?: boolean,
    owner?: GuardedTransactionScope,
    possibleAggregateReceipt?: boolean,
    searchIndexOnly?: boolean,
    scopedStatement?: string | null,
  ): R;
  query(
    sql: string,
    call: () => Promise<SqlResult>,
    owner?: GuardedTransactionScope,
    scopedControl?: boolean,
    scopedSearchIndex?: true,
  ): Promise<SqlResult>;
};

export function createGuardedSqlQuery(
  track: GuardedQueryDependencies['track'],
  epoch: ProtectedReadEpoch,
): GuardedQueryDependencies['query'] {
  return (sql, call, owner, scopedControl, scopedSearchIndex) => {
    if (protectedSqlRead(sql)) return call();
    // Only the exact native-owned TEMP port reaches this branch. It still
    // bars new physical readers and awaits native statement settlement.
    if (scopedControl) {
      epoch.pending++;
      const finish = () => {
        epoch.pending--;
        if (!epoch.pending && !epoch.dirtyTransactions)
          epoch.settleListeners?.forEach(listener => listener());
      };
      return (async () => {
        try {
          return await afterPhysicalReadersClose(epoch, call);
        } finally {
          finish();
        }
      })();
    }
    const searchIndexOnly = writesOnlySearchIndex(sql);
    return track(
      () =>
        afterPhysicalReadersClose(epoch, () =>
          // Outside a transaction a write commits when it ends.
          owner ? call() : commitAfterScreenReads(call),
        ),
      undefined,
      false,
      owner,
      false,
      searchIndexOnly,
      scopedSearchIndex && searchIndexOnly ? null : sql,
    );
  };
}
