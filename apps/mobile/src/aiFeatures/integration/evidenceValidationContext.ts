import type { EvidenceChunk } from '@orot/rag';
import { confirmScopedStamps } from '../../healthEvidence/healthContext/scopedValidationSettlement';
import type { EvidenceRecordIdentity } from '../../healthEvidence/currentEvidenceChunks';

export type ReadValidationChunks = (
  identities: readonly EvidenceRecordIdentity[],
  signal: AbortSignal,
) => Promise<readonly EvidenceChunk[]>;

/** A single validation operation can share a load, never a result across operations. */
export interface EvidenceValidationContext {
  /** True only for the readback of a source link. Reuse as model evidence
   * keeps the strict validator, including during protected source capture. */
  readonly savedSource?: true;
  once<T>(key: object, load: () => Promise<T>): Promise<T>;
  /** A merged proof may borrow only the exact revision at its own load. */
  requireCurrent?(revision: () => boolean): void;
  readSelectedChunks?(
    reader: ReadValidationChunks,
    identity: EvidenceRecordIdentity,
    signal: AbortSignal,
  ): Promise<readonly EvidenceChunk[]> | undefined;
}

type Validator = (
  signal: AbortSignal,
  context: EvidenceValidationContext,
) => Promise<boolean>;
const owned = new WeakMap<
  Validator,
  {
    reader: ReadValidationChunks;
    identity: EvidenceRecordIdentity;
  }
>();
const keyFor = ({ kind, id }: EvidenceRecordIdentity) =>
  JSON.stringify([kind, id]);

/** Internal validator metadata, never persisted or projected as evidence. */
export function bindExactReproof(
  validator: Validator,
  reader: ReadValidationChunks,
  identity: EvidenceRecordIdentity,
): Validator {
  owned.set(validator, { reader, identity });
  return validator;
}

export function validationContext(
  validators: readonly (Validator | undefined)[] = [],
): EvidenceValidationContext & { confirm(): Promise<boolean> } {
  const selections = new Map<
    ReadValidationChunks,
    Map<string, EvidenceRecordIdentity>
  >();
  for (const validator of validators) {
    const plan = validator && owned.get(validator);
    if (!plan) continue;
    const identities =
      selections.get(plan.reader) ?? new Map<string, EvidenceRecordIdentity>();
    identities.set(keyFor(plan.identity), plan.identity);
    selections.set(plan.reader, identities);
  }
  const loads = new Map<object, Promise<unknown>>();
  const requiredRevisions = new Set<() => boolean>();
  const context = {
    /** Every revision this operation borrowed, proved at one point in time. */
    confirm: () => confirmScopedStamps([...requiredRevisions]),
    requireCurrent: (revision: () => boolean) => {
      requiredRevisions.add(revision);
    },
    once<T>(key: object, load: () => Promise<T>): Promise<T> {
      let result = loads.get(key) as Promise<T> | undefined;
      if (!result) {
        result = Promise.resolve().then(load);
        loads.set(key, result);
      }
      return result;
    },
    readSelectedChunks(
      reader: ReadValidationChunks,
      identity: EvidenceRecordIdentity,
      signal: AbortSignal,
    ) {
      const identities = selections.get(reader);
      if (!identities?.has(keyFor(identity))) return;
      return context.once(reader, () =>
        reader([...identities.values()], signal),
      );
    },
  };
  return context;
}
