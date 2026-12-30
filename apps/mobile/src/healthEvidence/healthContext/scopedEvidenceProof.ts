import type { RecordKind, SqlExecutor } from '@orot/storage';
import {
  canonicalScopedEvidence as canonical,
  canonicalScopeGroups,
} from './scopedEvidenceCanonical';
import {
  checkScopedMutation,
  type ScopedEvidenceMutationWitness,
  type ScopedEvidenceStatus,
} from './scopedEvidenceMutation';
import {
  proveWithSettledScopedEpoch,
  type ScopedSettlement,
} from './scopedEvidenceSettlement';
export type {
  ScopedEvidenceMutationWitness,
  ScopedEvidenceStatus,
} from './scopedEvidenceMutation';

/** Only explicit canonical tuples are accepted. In particular, Maps, object
 * property order, non-finite numbers and omitted values cannot prove equality. */
export type ScopedEvidenceValue =
  null | boolean | number | string | readonly ScopedEvidenceValue[];

export type ScopedEvidenceMemberKind = RecordKind | 'meal_time';
export type ScopedEvidenceMember = Readonly<{
  kind: ScopedEvidenceMemberKind;
  id: string;
  revision: string;
  /** Exact local fields contributing to this selected query, not model prose. */
  projection: readonly ScopedEvidenceValue[];
}>;
export type ScopedEvidenceGroupSpec = Readonly<{
  key: string;
  kinds: readonly ScopedEvidenceMemberKind[];
}>;
export type ScopedEvidenceGroup = Readonly<{
  key: string;
  complete: boolean;
  members: readonly ScopedEvidenceMember[];
}>;
type ScopedEvidenceInput = Readonly<{
  owner: object;
  epoch: number;
  selector: readonly ScopedEvidenceValue[];
  /** Declared independently by the actual stock query, never inferred from returned rows. */
  expectedGroups: readonly ScopedEvidenceGroupSpec[];
  groups: readonly ScopedEvidenceGroup[];
  facts: readonly ScopedEvidenceValue[];
  coverage: readonly ScopedEvidenceValue[];
  mutationWitness?: ScopedEvidenceMutationWitness;
}>;

export type ScopedEvidenceReceipt = Readonly<{ kind: 'scoped_evidence' }>;
type Proof = Readonly<{
  owner: object;
  epoch: number;
  canonical: string;
  witness?: ScopedEvidenceMutationWitness;
  checkMutation?: ScopedEvidenceMutationWitness['current'];
}>;
const proofs = new WeakMap<ScopedEvidenceReceipt, Proof>();
const validEpoch = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
/** A receipt is local and opaque. Every expected group must positively report
 * complete membership, even when empty. The query declares those groups and
 * their record kinds before the read; this helper does not infer scope. */
export function createScopedEvidenceReceipt(
  input: ScopedEvidenceInput,
): ScopedEvidenceReceipt | undefined {
  if (
    !input.owner ||
    typeof input.owner !== 'object' ||
    !validEpoch(input.epoch) ||
    !Array.isArray(input.selector) ||
    !input.selector.length ||
    !Array.isArray(input.facts) ||
    !Array.isArray(input.coverage) ||
    !Array.isArray(input.expectedGroups) ||
    !Array.isArray(input.groups) ||
    !input.expectedGroups.length ||
    input.groups.length !== input.expectedGroups.length ||
    (input.mutationWitness !== undefined &&
      (input.mutationWitness.owner !== input.owner ||
        typeof input.mutationWitness.current !== 'function'))
  )
    return;
  try {
    const groups = canonicalScopeGroups(input.expectedGroups, input.groups);
    if (!groups) return;
    const proof = Object.freeze({
      owner: input.owner,
      epoch: input.epoch,
      witness: input.mutationWitness,
      checkMutation: input.mutationWitness?.current,
      canonical: canonical([
        input.selector,
        groups,
        input.facts,
        input.coverage,
      ]),
    });
    const receipt: ScopedEvidenceReceipt = Object.freeze({
      kind: 'scoped_evidence',
    });
    proofs.set(receipt, proof);
    return receipt;
  } catch {
    return;
  }
}

export function sameScopedEvidence(
  previous: ScopedEvidenceReceipt,
  latest: ScopedEvidenceReceipt,
): boolean {
  const a = proofs.get(previous);
  const b = proofs.get(latest);
  return !!a && !!b && a.owner === b.owner && a.canonical === b.canonical;
}

/** The authoritative repeat must be issued by the actual same native
 * witness, not merely contain equal final bytes. */
export function scopedEvidenceReceiptOwnsWitness(
  receipt: ScopedEvidenceReceipt,
  owner: object,
  epoch: number,
  witness: ScopedEvidenceMutationWitness,
) {
  const proof = proofs.get(receipt);
  return (
    !!proof &&
    proof.owner === owner &&
    proof.epoch === epoch &&
    proof.witness === witness &&
    proof.checkMutation === witness.current &&
    witness.owner === owner
  );
}

type LiveEvidenceCheck = ScopedSettlement &
  Readonly<{
    receipt: ScopedEvidenceReceipt;
    signal: AbortSignal;
    isCurrent(): boolean;
    owner(): object | undefined;
    settledEpoch(): number | undefined;
    protectedDataAvailable(): Promise<boolean>;
    /** The original stock selector runs again inside its own protected read. */
    read(signal: AbortSignal): Promise<ScopedEvidenceReceipt | undefined>;
    /** The existing writer may lend its own transaction to the same witness. */
    transaction?: SqlExecutor;
    /** A stock refresh already needs its actual fresh result even at the same epoch. */
    requireFreshRead?: true;
  }>;

/** Generation equality is a fast path only while the exact owner is positively
 * live. A different settled epoch requires a new complete same-scope receipt.
 * Neither a pending mutation nor a retired read may certify publication. */
export async function proveScopedEvidenceCurrent(
  input: LiveEvidenceCheck,
): Promise<ScopedEvidenceStatus> {
  const original = proofs.get(input.receipt);
  if (!original) return 'unavailable';
  const prior = original;
  const live = (): ScopedEvidenceStatus => {
    if (input.signal.aborted || !input.isCurrent()) return 'cancelled';
    const owner = input.owner();
    if (!owner) return 'unavailable';
    return owner === prior.owner ? 'current' : 'changed';
  };
  const checked = (epoch: number): ScopedEvidenceStatus => {
    const status = live();
    return status !== 'current'
      ? status
      : input.settledEpoch() === epoch
        ? 'current'
        : 'unavailable';
  };
  const unavailable = () => {
    try {
      const status = live();
      return status === 'current' ? 'unavailable' : status;
    } catch {
      return input.signal.aborted ? 'cancelled' : 'unavailable';
    }
  };
  async function attempt(epoch: number): Promise<ScopedEvidenceStatus> {
    try {
      if ((await input.protectedDataAvailable()) !== true) return unavailable();
      const before = checked(epoch);
      if (before !== 'current') return before;
      if (epoch === prior.epoch && !prior.witness)
        return input.requireFreshRead ? 'unavailable' : 'current';
      const mutations = await checkScopedMutation(
        prior,
        input,
        epoch,
        live,
        checked,
      );
      if (mutations !== 'current') return mutations;
      if (epoch === prior.epoch && !input.requireFreshRead) {
        if ((await input.protectedDataAvailable()) !== true)
          return unavailable();
        return checked(epoch);
      }
      const latest = await input.read(input.signal);
      const after = checked(epoch);
      if (after !== 'current') return after;
      if (!latest) return 'unavailable';
      const proof = proofs.get(latest);
      if (
        !proof ||
        proof.epoch !== epoch ||
        proof.witness !== prior.witness ||
        proof.checkMutation !== prior.checkMutation
      )
        return 'unavailable';
      if ((await input.protectedDataAvailable()) !== true) return unavailable();
      const final = checked(epoch);
      if (final !== 'current') return final;
      const finalMutations = await checkScopedMutation(
        prior,
        input,
        epoch,
        live,
        checked,
      );
      if (finalMutations !== 'current') return finalMutations;
      if ((await input.protectedDataAvailable()) !== true) return unavailable();
      const committed = checked(epoch);
      if (committed !== 'current') return committed;
      return sameScopedEvidence(input.receipt, latest) ? 'current' : 'changed';
    } catch {
      return unavailable();
    }
  }
  return proveWithSettledScopedEpoch({
    ...input,
    live,
    attempt,
    onCurrent: epoch => {
      input.onCurrent?.(epoch);
      if (prior.witness) input.onWitnessCurrent?.(epoch);
    },
    initialEpoch: prior.epoch,
    mayWait: !!prior.witness && !input.transaction,
  });
}
