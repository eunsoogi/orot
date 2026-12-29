import type { ScopedEvidenceStatus } from './scopedEvidenceMutation';

export type ScopedSettlement = Readonly<{
  /** Only the same native connection's positive settlement, never a timer. */
  waitForSettlement?(signal: AbortSignal): Promise<boolean>;
  onCurrent?(epoch: number): void;
  onWitnessCurrent?(epoch: number): void;
}>;

const valid = (epoch: unknown): epoch is number =>
  typeof epoch === 'number' && Number.isSafeInteger(epoch) && epoch >= 0;

/** Re-enter the ORIGINAL witness after actual forward settlement. In
 * particular a relevant OLD/NEW event remains changed even after restore.
 * A borrowed writer must never wait for its own transaction. */
export async function proveWithSettledScopedEpoch(
  input: ScopedSettlement & {
    signal: AbortSignal;
    initialEpoch: number;
    mayWait: boolean;
    live(): ScopedEvidenceStatus;
    settledEpoch(): number | undefined;
    attempt(epoch: number): Promise<ScopedEvidenceStatus>;
  },
): Promise<ScopedEvidenceStatus> {
  try {
    const initial = input.live();
    if (initial !== 'current') return initial;
    let epoch = input.settledEpoch();
    const wait = input.mayWait ? input.waitForSettlement : undefined;
    if (epoch === undefined && wait) {
      if (!(await wait(input.signal))) {
        const status = input.live();
        return status === 'current' ? 'unavailable' : status;
      }
      const status = input.live();
      if (status !== 'current') return status;
      epoch = input.settledEpoch();
    }
    while (valid(epoch) && epoch >= input.initialEpoch) {
      const result = await input.attempt(epoch);
      if (result === 'changed' || result === 'cancelled') return result;
      const status = input.live();
      if (status !== 'current') return status;
      const next = input.settledEpoch();
      if (result === 'current' && next === epoch) {
        input.onCurrent?.(epoch);
        return 'current';
      }
      // Missing/unknown proof with no actual progression remains unavailable.
      if (!wait || (next !== undefined && next <= epoch)) return 'unavailable';
      if (!(await wait(input.signal))) {
        const after = input.live();
        return after === 'current' ? 'unavailable' : after;
      }
      const after = input.live();
      if (after !== 'current') return after;
      const advanced = input.settledEpoch();
      if (!valid(advanced) || advanced <= epoch) return 'unavailable';
      epoch = advanced;
    }
    return 'unavailable';
  } catch {
    return input.signal.aborted ? 'cancelled' : 'unavailable';
  }
}
