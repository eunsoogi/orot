import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import {
  acquireIndependentReadEpoch,
  settledRecordMutation,
  protectedDatabaseOwnerIdentity,
} from '../../storage/protectedReadEpoch';
import { hasMemoryOnlyTempStore } from '../../storage/memoryOnlyTempStore';
import {
  beginPatternMembership,
  type PatternScopedSelection,
} from '../../healthEvidence/healthContext/scopedPatternMembership';
import type {
  ScopedEvidenceReceipt,
  ScopedEvidenceMutationWitness,
} from '../../healthEvidence/healthContext/scopedEvidenceProof';
import type { ScopedMutationRule } from '../../storage/scopedRecordMutationWitness';
import type { Selection } from './selectedHealthPatternTypes';

export type ProtectedPatternOwner = {
  isCurrent(): boolean;
  protectedDataAvailable(): Promise<boolean>;
};
export type PatternStockRead<T> = (
  tx: SqlExecutor,
  current: () => boolean,
  signal: AbortSignal,
) => Promise<T | undefined>;

/** One actual stock read. The optional descriptor and member collection is
 * within the same protected transaction as the existing selected facts. */
export async function readPatternStockProof<T>(
  database: SqlDatabase,
  owner: ProtectedPatternOwner,
  input: Selection,
  read: PatternStockRead<T>,
  selection?: PatternScopedSelection,
  witness?: ScopedEvidenceMutationWitness,
  collectRules = false,
) {
  const proof = acquireIndependentReadEpoch(database);
  if (!proof) return { status: 'denied' } as const;
  const owns = () =>
    !input.signal.aborted &&
    input.isCurrent() &&
    owner.isCurrent() &&
    proof.current();
  const available = async () =>
    owns() && (await owner.protectedDataAvailable()) && owns();
  try {
    if (!(await available())) return { status: 'denied' } as const;
    const epoch = settledRecordMutation(database);
    const identity = protectedDatabaseOwnerIdentity(database);
    if (epoch === undefined) return { status: 'denied' } as const;
    let admitted = false;
    let value: T | undefined;
    let membership: ScopedEvidenceReceipt | undefined;
    let rules: readonly ScopedMutationRule[] | undefined;
    await database.transaction(async tx => {
      if (!owns() || !(await hasMemoryOnlyTempStore(tx)) || !owns()) return;
      admitted = true;
      const scope =
        selection && identity
          ? beginPatternMembership(tx, input.signal, selection)
          : undefined;
      try {
        value = await read(tx, owns, input.signal);
        if (scope && identity && value !== undefined && owns()) {
          membership = scope.finish(identity, epoch, value, witness);
          if (membership && collectRules) {
            try {
              rules = scope.rules();
            } catch {
              // An optional unproved descriptor never permits relaxation.
            }
          }
        }
      } finally {
        scope?.dispose();
      }
    });
    if (!admitted || !(await available())) return { status: 'denied' } as const;
    if (value === undefined) return { status: 'non-comparable' } as const;
    return {
      status: 'ready',
      value,
      membership,
      rules,
      epoch,
      identity,
    } as const;
  } catch {
    return { status: owns() ? 'failed' : 'denied' } as const;
  } finally {
    proof.dispose();
  }
}
