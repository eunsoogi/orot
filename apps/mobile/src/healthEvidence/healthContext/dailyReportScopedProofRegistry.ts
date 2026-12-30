import type { SqlExecutor } from '@orot/storage';
import { ownedScopedRecordEpoch } from '../../storage/scopedMutationControl';
import type { ScopedDailyProof } from './dailyReportScopedSnapshotAdmission';
import type { DailyReportSnapshotResult } from './dailyReportSnapshotResult';

/** An opaque live receipt attaches only to the exact local snapshot produced
 * by the shared native admission or its successful fresh reproof. */
const proofs = new WeakMap<DailyReportSnapshotResult, ScopedDailyProof>();
const live = (proof: ScopedDailyProof) =>
  proof.requestOwner.current() &&
  proof.lifetime.current() &&
  proof.lifetime.nativeProtection()?.signal.aborted === false;
export const scopedDailySnapshotProof = (snapshot: DailyReportSnapshotResult) =>
  proofs.get(snapshot);
export function bindScopedDailySnapshot(
  snapshot: DailyReportSnapshotResult,
  proof: ScopedDailyProof,
) {
  proofs.set(snapshot, proof);
}
export function dailyScopedSnapshotIssued(
  snapshot: DailyReportSnapshotResult | undefined,
) {
  return !!snapshot && proofs.has(snapshot);
}
export function sameDailyScopedSnapshotReceipt(
  original: DailyReportSnapshotResult | undefined,
  latest: DailyReportSnapshotResult,
) {
  const proof = original && proofs.get(original);
  return !!proof && live(proof) && proofs.get(latest) === proof;
}

type WriteProof = {
  tx: SqlExecutor;
  epoch: number;
  proof: ScopedDailyProof;
  snapshot: DailyReportSnapshotResult;
};
const borrowed = new WeakMap<DailyReportSnapshotResult, WriteProof>();
/** Called only after the shared proof completed inside this actual borrowed writer. */
export function bindScopedDailyWriter(
  snapshot: DailyReportSnapshotResult,
  proof: ScopedDailyProof,
  tx: SqlExecutor,
  expectedEpoch: number,
) {
  const epoch = ownedScopedRecordEpoch(tx, proof.owner);
  if (
    epoch !== undefined &&
    epoch === expectedEpoch &&
    live(proof) &&
    proofs.get(snapshot) === proof
  )
    borrowed.set(snapshot, { tx, epoch, proof, snapshot });
}
export type DailyScopedWriterReceipt = Readonly<{
  kind: 'daily-scoped-writer';
}>;
const receipts = new WeakMap<
  DailyScopedWriterReceipt,
  WriteProof & { revision: string }
>();
const current = (value: WriteProof, tx: SqlExecutor) =>
  value.tx === tx &&
  live(value.proof) &&
  proofs.get(value.snapshot) === value.proof &&
  ownedScopedRecordEpoch(tx, value.proof.owner) === value.epoch;
export function issueDailyScopedWriterReceipt(
  snapshot: DailyReportSnapshotResult,
  tx: SqlExecutor,
  revision: string,
) {
  const value = borrowed.get(snapshot);
  if (!value || !current(value, tx)) return;
  const receipt: DailyScopedWriterReceipt = Object.freeze({
    kind: 'daily-scoped-writer',
  });
  borrowed.delete(snapshot);
  receipts.set(receipt, { ...value, revision });
  return receipt;
}
/** Storage accepts this only once, on the same native writer and epoch. A
 * shaped object or a receipt from a different operation supplies no authority. */
export function consumeDailyScopedWriterReceipt(
  receipt: DailyScopedWriterReceipt,
  tx: SqlExecutor,
) {
  const value = receipts.get(receipt);
  receipts.delete(receipt);
  if (!value || !current(value, tx)) return;
  const { mutationGeneration, deletionGeneration } =
    value.snapshot.sourceSnapshot;
  return { mutationGeneration, deletionGeneration, revision: value.revision };
}

export function dailyScopedSnapshotStillOwned(
  snapshot: DailyReportSnapshotResult | undefined,
) {
  const proof = snapshot && proofs.get(snapshot);
  return !proof || live(proof);
}
