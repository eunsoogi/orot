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
  ): R;
  query(
    sql: string,
    call: () => Promise<SqlResult>,
    owner?: GuardedTransactionScope,
  ): Promise<SqlResult>;
};

export function createGuardedSqlQuery(
  track: GuardedQueryDependencies['track'],
  epoch: ProtectedReadEpoch,
): GuardedQueryDependencies['query'] {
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
      false,
      writesOnlySearchIndex(sql),
    );
  };
}
