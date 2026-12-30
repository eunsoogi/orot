import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import {
  protectedDatabaseOwnerIdentity,
  settledRecordMutation,
} from '../../storage/protectedReadEpoch';
import {
  createScopedRecordMutationWitness,
  type ScopedMutationRule,
} from '../../storage/scopedRecordMutationWitness';
import {
  sameScopedEvidence,
  scopedEvidenceReceiptOwnsWitness,
  type ScopedEvidenceReceipt,
  type ScopedEvidenceStatus,
} from './scopedEvidenceProof';

export type OwnedScopedEvidenceWitness = NonNullable<
  Awaited<ReturnType<typeof createScopedRecordMutationWitness>>
>;
type Repeated<T> = Readonly<{
  receipt: ScopedEvidenceReceipt;
  epoch: number;
  value: T;
}>;
type AdmissionInput<T> = Readonly<{
  database: SqlDatabase;
  owner: object;
  epoch: number;
  priorReceipt: ScopedEvidenceReceipt;
  rules:
    | readonly ScopedMutationRule[]
    | ((tx: SqlExecutor) => Promise<readonly ScopedMutationRule[] | undefined>);
  signal: AbortSignal;
  isCurrent(): boolean;
  protectedDataAvailable(): Promise<boolean>;
  /** Reexecute the unchanged authoritative stock reader with this exact
   * witness attached, after the native setup transaction has settled. */
}> &
  (
    | {
        read(
          witness: OwnedScopedEvidenceWitness,
        ): Promise<Repeated<T> | undefined>;
        readInTransaction?: never;
      }
    | {
        read?: never;
        readInTransaction(
          tx: SqlExecutor,
          witness: OwnedScopedEvidenceWitness,
        ): Promise<Repeated<T> | undefined>;
      }
  );
type Result<T> =
  | {
      status: 'ready';
      witness: OwnedScopedEvidenceWitness;
      repeat: Repeated<T>;
    }
  | { status: 'strict' | Exclude<ScopedEvidenceStatus, 'current'> };

/** The shared actual native owner arms before the authoritative read.
 * A dynamic descriptor prepass is never itself the authorized result.
 * No nested writer transaction or provider dispatch occurs here. */
export async function admitScopedEvidenceWitness<T>(
  input: AdmissionInput<T>,
): Promise<Result<T>> {
  const live = () =>
    !input.signal.aborted &&
    input.isCurrent() &&
    protectedDatabaseOwnerIdentity(input.database) === input.owner;
  const settled = () =>
    live() && settledRecordMutation(input.database) === input.epoch;
  const rejected = (): Result<T> => ({
    status:
      input.signal.aborted || !input.isCurrent()
        ? 'cancelled'
        : protectedDatabaseOwnerIdentity(input.database) !== input.owner
          ? 'changed'
          : 'unavailable',
  });
  const available = async () =>
    settled() && (await input.protectedDataAvailable()) && settled();
  const slot: { value?: OwnedScopedEvidenceWitness } = {};
  let kept = false;
  let readStarted = false;
  let inside: Repeated<T> | undefined;
  try {
    if (!(await available())) return rejected();
    try {
      await input.database.transaction(async tx => {
        if (settled()) {
          const rules =
            typeof input.rules === 'function'
              ? await input.rules(tx)
              : input.rules;
          if (!rules || !settled()) return;
          slot.value = await createScopedRecordMutationWitness(
            input.database,
            tx,
            rules,
            live,
          );
          if (slot.value && input.readInTransaction) {
            readStarted = true;
            inside = await input.readInTransaction(tx, slot.value);
          }
        }
      });
    } catch {
      // No positive optional witness is not authority to relax the old
      // strict fence. Its exact original owner/epoch still must be current.
      return !readStarted && (await available())
        ? { status: 'strict' }
        : rejected();
    }
    if (!(await available())) return rejected();
    const witness = slot.value;
    if (!witness) return { status: 'strict' };
    const repeat = input.read ? await input.read(witness) : inside;
    if (!repeat || repeat.epoch !== input.epoch || !(await available()))
      return rejected();
    if (
      !scopedEvidenceReceiptOwnsWitness(
        repeat.receipt,
        input.owner,
        input.epoch,
        witness,
      )
    )
      return { status: 'unavailable' };
    if (!sameScopedEvidence(input.priorReceipt, repeat.receipt))
      return { status: 'changed' };
    const status = await witness.current({
      signal: input.signal,
      fromEpoch: input.epoch,
      toEpoch: input.epoch,
    });
    if (status !== 'current') return { status };
    if (!(await available())) return rejected();
    kept = true;
    return { status: 'ready', witness, repeat };
  } catch {
    return rejected();
  } finally {
    if (!kept) await slot.value?.dispose().catch(() => {});
  }
}
