import {
  bindScopedDailySnapshot,
  scopedDailySnapshotProof,
  bindScopedDailyWriter,
} from './dailyReportScopedProofRegistry';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import {
  protectedDatabaseOwnerIdentity,
  settledRecordMutation,
  awaitIndependentReadSettlementResult,
} from '../../storage/protectedReadLease';
import { ownedScopedRecordEpoch } from '../../storage/scopedMutationControl';
import { readDailyReportSnapshot } from './dailyReportSnapshot';
import { readHealthContextGeneration } from './generation';
import { type OmittedDailyDocumentRead } from './dailyReportDocumentInventory';
import { prepareDailyMutationRules } from './dailyReportMutationRules';
import { dailyScopedEvidenceReceipt } from './dailyReportScopedReceipt';
import { admitDailyScopedSnapshot } from './dailyReportScopedSnapshotAdmission';
import { proveScopedEvidenceCurrent } from './scopedEvidenceProof';
import { ScopedHealthRun } from './scopedHealthRun';
import type { DailyReportSnapshotResult } from './dailyReportSnapshotResult';
import type { DailyReportCalendarWindow } from './dailyReportWindow';
import type { EvidenceCandidateScope } from '../evidenceCandidateScope';

export type DailyScopedInspection =
  | { status: 'equivalent'; snapshot: DailyReportSnapshotResult; epoch: number }
  | { status: 'mismatch' | 'retired' | 'unavailable' };

/** One actual stock generation owns its live scope witnesses, including
 * early prepass, pre-dispatch restart, provider execution and publication.
 * Ordinary saved lookups and custom/raw readers never mint this authority. */
export function createDailyScopedSnapshotOwner(
  database: SqlDatabase,
  run: ScopedHealthRun,
  warmMetadata = false,
) {
  const proofFor = (snapshot: DailyReportSnapshotResult) => {
    const proof = scopedDailySnapshotProof(snapshot);
    return proof?.requestOwner === run ? proof : undefined;
  };
  let scopeLifetime: ScopedHealthRun | undefined;
  const createScopeLifetime = () => {
    const lifetime = new ScopedHealthRun(run.signal);
    if (!run.own(() => lifetime.dispose())) return undefined;
    scopeLifetime = lifetime;
    return lifetime;
  };
  async function read(
    calendar: DailyReportCalendarWindow,
    scope: EvidenceCandidateScope,
    signal: AbortSignal,
  ) {
    const owner = protectedDatabaseOwnerIdentity(database);
    const lifetime =
      owner && settledRecordMutation(database) !== undefined
        ? (scopeLifetime ?? createScopeLifetime())
        : undefined;
    const result = await admitDailyScopedSnapshot(
      database,
      run,
      lifetime,
      calendar,
      scope,
      signal,
      warmMetadata,
    );
    if (result.proof) bindScopedDailySnapshot(result.snapshot, result.proof);
    return result.snapshot;
  }
  const inspect = async (
    original: DailyReportSnapshotResult,
    calendar: DailyReportCalendarWindow,
    scope: EvidenceCandidateScope,
    signal: AbortSignal,
    transaction?: SqlExecutor,
    omission?: OmittedDailyDocumentRead,
  ): Promise<DailyScopedInspection | undefined> => {
    const proof = proofFor(original);
    if (!proof) return;
    const protection = proof.lifetime.nativeProtection();
    if (
      !protection ||
      !run.current() ||
      !proof.lifetime.current() ||
      signal.aborted ||
      protection.signal.aborted
    )
      return { status: 'retired' };
    const epoch = () =>
      transaction
        ? ownedScopedRecordEpoch(transaction, proof.owner)
        : settledRecordMutation(database);
    let snapshot: DailyReportSnapshotResult | undefined;
    let readEpoch: number | undefined;
    const result = await proveScopedEvidenceCurrent({
      receipt: proof.receipt,
      signal,
      isCurrent: () =>
        run.current() && proof.lifetime.current() && !protection.signal.aborted,
      owner: () => protectedDatabaseOwnerIdentity(database),
      settledEpoch: epoch,
      ...(!transaction && {
        waitForSettlement: async (settlementSignal: AbortSignal) =>
          (await awaitIndependentReadSettlementResult(
            database,
            undefined,
            settlementSignal,
          )) === 'settled',
      }),
      protectedDataAvailable: protection.available,
      transaction,
      requireFreshRead: true,
      async read(readSignal) {
        const before = epoch();
        if (before === undefined) return;
        const collect = prepareDailyMutationRules();
        const value = await readDailyReportSnapshot(
          database,
          calendar,
          scope,
          readSignal,
          transaction,
          omission,
          collect.capture,
        );
        const generation = await readHealthContextGeneration(
          transaction ?? database,
        );
        if (
          epoch() !== before ||
          generation.mutationGeneration !==
            value.sourceSnapshot.mutationGeneration ||
          generation.deletionGeneration !==
            value.sourceSnapshot.deletionGeneration
        )
          return;
        snapshot = value;
        readEpoch = before;
        return dailyScopedEvidenceReceipt({
          owner: proof.owner,
          epoch: before,
          calendar,
          scope,
          membershipIdentity: collect.identity(),
          snapshot: value,
          witness: proof.witness,
        });
      },
    });
    if (
      result === 'current' &&
      snapshot &&
      readEpoch !== undefined &&
      epoch() === readEpoch
    ) {
      // A reproof remains bound to its original witness, never a rearmed one.
      bindScopedDailySnapshot(snapshot, proof);
      if (transaction)
        bindScopedDailyWriter(snapshot, proof, transaction, readEpoch);
      return { status: 'equivalent', snapshot, epoch: readEpoch };
    }
    return {
      status:
        result === 'changed'
          ? 'mismatch'
          : result === 'cancelled'
            ? 'retired'
            : 'unavailable',
    };
  };
  return {
    read,
    inspect,
    has: (snapshot: DailyReportSnapshotResult) => !!proofFor(snapshot),
  };
}
