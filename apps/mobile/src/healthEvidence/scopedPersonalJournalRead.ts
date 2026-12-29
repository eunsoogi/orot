import { ownedScopedRecordEpoch } from '../storage/scopedMutationControl';
import type { ScopedHealthRun } from './healthContext/scopedHealthRun';
import type { OwnedScopedEvidenceWitness } from './healthContext/scopedEvidenceWitnessAdmission';

/** The authoritative stock repeat already established the original source
 * scope. Inside a borrowed journal writer, reprove its actual event interval,
 * not a nested reader or a new equivalent receipt. */
export function trackPersonalJournalRead(input: {
  run: ScopedHealthRun;
  owner: object;
  live(): boolean;
  available(): boolean;
  protection: NonNullable<ReturnType<ScopedHealthRun['nativeProtection']>>;
  witness: OwnedScopedEvidenceWitness;
  epoch: number;
}) {
  const { run, owner, live, available, protection, witness, epoch } = input;
  run.trackRead(async tx => {
    const toEpoch = ownedScopedRecordEpoch(tx, owner);
    const current = () =>
      live() && available() && ownedScopedRecordEpoch(tx, owner) === toEpoch;
    if (toEpoch === undefined || !current() || !(await protection.available()))
      return false;
    const status = await witness.current({
      signal: run.signal,
      fromEpoch: epoch,
      toEpoch,
      transaction: tx,
    });
    return (
      status === 'current' &&
      current() &&
      (await protection.available()) &&
      current()
    );
  });
}
