import type { SqlExecutor } from '@orot/storage';

export type ScopedEvidenceStatus =
  'current' | 'changed' | 'unavailable' | 'cancelled';

/** A stock connection-owned scope witness observes actual events, including
 * an admitted row that disappears and is later restored with identical bytes.
 * No caller can turn an equivalent snapshot alone into this authority. */
export type ScopedEvidenceMutationWitness = Readonly<{
  owner: object;
  current(
    input: Readonly<{
      signal: AbortSignal;
      fromEpoch: number;
      toEpoch: number;
      transaction?: SqlExecutor;
    }>,
  ): Promise<ScopedEvidenceStatus>;
}>;

type Captured = Readonly<{
  owner: object;
  epoch: number;
  witness?: ScopedEvidenceMutationWitness;
  checkMutation?: ScopedEvidenceMutationWitness['current'];
}>;

/** Use only the originally issued event witness, never a similarly shaped
 * replacement. A positive scope touch survives a later equivalent snapshot. */
export async function checkScopedMutation(
  prior: Captured,
  input: { signal: AbortSignal; transaction?: SqlExecutor },
  epoch: number,
  live: () => ScopedEvidenceStatus,
  checked: (epoch: number) => ScopedEvidenceStatus,
): Promise<ScopedEvidenceStatus> {
  if (
    !prior.witness ||
    !prior.checkMutation ||
    prior.witness.owner !== prior.owner ||
    prior.witness.current !== prior.checkMutation
  )
    return 'unavailable';
  const result = await prior.checkMutation.call(prior.witness, {
    signal: input.signal,
    fromEpoch: prior.epoch,
    toEpoch: epoch,
    transaction: input.transaction,
  });
  const status = live();
  if (status !== 'current') return status;
  if (
    prior.witness.owner !== prior.owner ||
    prior.witness.current !== prior.checkMutation
  )
    return 'unavailable';
  if (result === 'changed' || result === 'cancelled') return result;
  if (result !== 'current') return 'unavailable';
  return checked(epoch);
}
