import type { SqlDatabase } from '@orot/storage';
import {
  protectedDatabaseOwnerIdentity,
  settledRecordMutation,
  awaitIndependentReadSettlementResult,
} from '../../storage/protectedReadEpoch';
import type { ScopedHealthRun } from './scopedHealthRun';
import { HealthContextChangedError } from './healthContextChangedError';

/** No provider has received this initial selector. Shared DB work can move
 * the same owner's settled epoch before admission. Read the identical stock
 * selector at an actually advanced epoch; unknown, unchanged, retired or
 * cancelled work never permits another attempt. Issued witnesses do not use
 * this helper and are therefore never replaced by an equivalent new one. */
export async function readInitialSettledScope<T>(
  database: SqlDatabase,
  run: ScopedHealthRun,
  current: () => boolean,
  signal: AbortSignal,
  attempt: () => Promise<T>,
): Promise<T> {
  const owner = protectedDatabaseOwnerIdentity(database);
  if (!owner) return attempt();
  const live = () =>
    current() &&
    run.current() &&
    !signal.aborted &&
    !run.nativeRetired() &&
    protectedDatabaseOwnerIdentity(database) === owner;
  const settled = async () => {
    const observed = settledRecordMutation(database);
    if (observed !== undefined) return observed;
    if (
      !live() ||
      (await awaitIndependentReadSettlementResult(
        database,
        undefined,
        signal,
      )) !== 'settled'
    )
      return;
    return live() ? settledRecordMutation(database) : undefined;
  };
  let epoch = await settled();
  for (;;) {
    try {
      return await attempt();
    } catch (error) {
      if (
        !(error instanceof HealthContextChangedError) ||
        !live() ||
        epoch === undefined
      )
        throw error;
      const advanced = await settled();
      if (advanced === undefined || advanced <= epoch || !live()) throw error;
      epoch = advanced;
    }
  }
}
