import type { SqlDatabase } from '@orot/storage';
import {
  protectedDatabaseOwnerIdentity,
  settledRecordMutation,
} from '../../storage/protectedReadLease';
import { ownedScopedRecordEpoch } from '../../storage/scopedMutationControl';
import { readDailyReportSnapshot } from './dailyReportSnapshot';
import { dailyDocumentOmissionFor } from './dailyReportDocumentInventory';
import {
  prepareDailyMutationRules,
  dailyNativeMutationRules,
} from './dailyReportMutationRules';
import { dailyScopedEvidenceReceipt } from './dailyReportScopedReceipt';
import {
  admitScopedEvidenceWitness,
  type OwnedScopedEvidenceWitness,
} from './scopedEvidenceWitnessAdmission';
import type { ScopedEvidenceReceipt } from './scopedEvidenceProof';
import type { ScopedHealthRun } from './scopedHealthRun';
import type { DailyReportSnapshotResult } from './dailyReportSnapshotResult';
import type { DailyReportCalendarWindow } from './dailyReportWindow';
import type { EvidenceCandidateScope } from '../evidenceCandidateScope';

export type ScopedDailyProof = Readonly<{
  owner: object;
  requestOwner: ScopedHealthRun;
  epoch: number;
  lifetime: ScopedHealthRun;
  receipt: ScopedEvidenceReceipt;
  witness: OwnedScopedEvidenceWitness;
}>;

/** Prepare the actual Daily reader under the shared native witness admission.
 * The first stock snapshot is a disposable descriptor prepass; an actual
 * authoritative repeat inside the common native transaction owns the receipt. */
export async function admitDailyScopedSnapshot(
  database: SqlDatabase,
  run: ScopedHealthRun,
  lifetime: ScopedHealthRun | undefined,
  calendar: DailyReportCalendarWindow,
  scope: EvidenceCandidateScope,
  signal: AbortSignal,
  warmMetadata = false,
): Promise<{ snapshot: DailyReportSnapshotResult; proof?: ScopedDailyProof }> {
  const owner = protectedDatabaseOwnerIdentity(database);
  const epoch = settledRecordMutation(database);
  const protection = lifetime?.nativeProtection();
  if (!owner || epoch === undefined || !lifetime || !protection)
    return {
      snapshot: await readDailyReportSnapshot(
        database,
        calendar,
        scope,
        signal,
      ),
    };
  const current = () =>
    run.current() &&
    lifetime.current() &&
    !signal.aborted &&
    !protection.signal.aborted &&
    protectedDatabaseOwnerIdentity(database) === owner;
  if (!current() || !(await protection.available()) || !current())
    throw new Error('Daily scoped read retired.');
  const preparation = prepareDailyMutationRules();
  const prepass = await readDailyReportSnapshot(
    database,
    calendar,
    scope,
    signal,
    undefined,
    undefined,
    preparation.capture,
  );
  if (!current() || !(await protection.available()) || !current())
    throw new Error('Daily scoped prepass retired.');
  // Ordinary setup may have changed the epoch or may be unproven. Preserve
  // the existing strict reader instead of claiming a live event witness.
  if (settledRecordMutation(database) !== epoch) return { snapshot: prepass };
  const prior = dailyScopedEvidenceReceipt({
    owner,
    epoch,
    calendar,
    scope,
    membershipIdentity: preparation.identity(),
    snapshot: prepass,
  });
  if (!prior) return { snapshot: prepass };
  const rules = preparation.seal();
  const result = await admitScopedEvidenceWitness({
    database,
    owner,
    epoch,
    priorReceipt: prior,
    rules: tx => dailyNativeMutationRules(tx, rules, warmMetadata),
    signal,
    isCurrent: current,
    protectedDataAvailable: protection.available,
    async readInTransaction(tx, witness) {
      if (ownedScopedRecordEpoch(tx, owner) !== epoch) return;
      const collect = prepareDailyMutationRules();
      const value = await readDailyReportSnapshot(
        database,
        calendar,
        scope,
        signal,
        tx,
        dailyDocumentOmissionFor(prepass),
        collect.capture,
      );
      if (!current() || ownedScopedRecordEpoch(tx, owner) !== epoch) return;
      const receipt = dailyScopedEvidenceReceipt({
        owner,
        epoch,
        calendar,
        scope,
        membershipIdentity: collect.identity(),
        snapshot: value,
        witness,
      });
      return receipt ? { receipt, epoch, value } : undefined;
    },
  });
  if (result.status === 'strict' && current()) return { snapshot: prepass };
  if (result.status !== 'ready')
    throw new Error('Daily scoped evidence unavailable.');
  if (!lifetime.own(() => result.witness.dispose()) || !current())
    throw new Error('Daily scoped evidence retired.');
  return {
    snapshot: result.repeat.value,
    proof: {
      owner,
      requestOwner: run,
      epoch,
      lifetime,
      receipt: result.repeat.receipt,
      witness: result.witness,
    },
  };
}
