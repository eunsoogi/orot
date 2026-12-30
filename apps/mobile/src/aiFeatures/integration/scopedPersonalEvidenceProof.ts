import type { SqlDatabase } from '@orot/storage';
import { settledRecordMutation } from '../../storage/protectedReadEpoch';
import {
  ownedScopedRecordEpoch,
  ownedTransactions,
  scopedMutationControlVersion,
} from '../../storage/scopedMutationControl';
import { stableJson } from './evidenceUtils';
import type { EvidenceValidationContext } from './evidenceValidationContext';

export type PersonalEvidenceScopeConfirmation = { current(): boolean };
export type PersonalEvidenceScopeProof = (
  signal: AbortSignal,
) => Promise<PersonalEvidenceScopeConfirmation | undefined>;

/** Each actual validation operation shares one exact scope reproof; every
 * individual original source validator still runs. Recheck its synchronous
 * owner/epoch at the final registry validation boundary. */
export async function validatePersonalEvidenceScope(
  proof: PersonalEvidenceScopeProof | undefined,
  signal: AbortSignal,
  context: EvidenceValidationContext,
) {
  if (!proof) return !signal.aborted;
  if (signal.aborted || !context.requireCurrent) return false;
  const confirmed = await context.once(proof, () => proof(signal));
  if (!confirmed || signal.aborted || !confirmed.current()) return false;
  context.requireCurrent(confirmed.current);
  return true;
}

export async function strictPersonalStamp(
  database: SqlDatabase,
  owner: object,
  epoch: number,
) {
  let stamp: string | undefined;
  let legacy = false;
  await database.transaction(async tx => {
    if (!ownedTransactions.has(tx)) {
      legacy = true;
      return;
    }
    if (ownedScopedRecordEpoch(tx, owner) !== epoch) return;
    const result = await tx.execute(
      'SELECT schema_version,data_version FROM pragma_schema_version CROSS JOIN pragma_data_version',
    );
    const row = result.rows[0];
    if (
      result.rows.length === 1 &&
      typeof row?.schema_version === 'number' &&
      typeof row?.data_version === 'number' &&
      ownedScopedRecordEpoch(tx, owner) === epoch
    )
      stamp = stableJson([
        row.schema_version,
        row.data_version,
        scopedMutationControlVersion(owner),
      ]);
  });
  if (settledRecordMutation(database) !== epoch)
    return { kind: 'unavailable' } as const;
  if (legacy) return { kind: 'legacy' } as const;
  return stamp
    ? ({ kind: 'current', stamp } as const)
    : ({ kind: 'unavailable' } as const);
}

/** Same strict stock source stamp and native owner, used only when a scoped
 * receipt cannot be issued. This does not relax the original epoch fence. */
export function createStrictPersonalScopeProof({
  database,
  owner,
  epoch,
  live,
  protection,
  stamp,
}: {
  database: SqlDatabase;
  owner: object;
  epoch: number;
  live(): boolean;
  protection?: { signal: AbortSignal; available(): Promise<boolean> };
  stamp: string;
}): PersonalEvidenceScopeProof {
  return async checkSignal => {
    const control = scopedMutationControlVersion(owner);
    const current = () =>
      !checkSignal.aborted &&
      live() &&
      settledRecordMutation(database) === epoch &&
      scopedMutationControlVersion(owner) === control &&
      (!protection || !protection.signal.aborted);
    if (!current() || (protection && !(await protection.available()))) return;
    const latest = await strictPersonalStamp(database, owner, epoch).catch(
      () => ({ kind: 'unavailable' }) as const,
    );
    if (latest.kind !== 'current' || latest.stamp !== stamp || !current())
      return;
    return { current };
  };
}
