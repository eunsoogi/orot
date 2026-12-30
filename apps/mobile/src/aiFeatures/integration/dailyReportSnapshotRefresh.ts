import type { createDailyScopedSnapshotOwner } from '../../healthEvidence/healthContext/dailyReportScopedSnapshot';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import type { EvidenceCandidateScope } from '../../healthEvidence/evidenceCandidateScope';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import type { DailyReportSnapshotResult } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';
import { readDailyReportSnapshot } from '../../healthEvidence/healthContext/dailyReportSnapshot';
import { dailyDocumentOmissionFor } from '../../healthEvidence/healthContext/dailyReportDocumentInventory';
import { readHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { stableJson } from './evidenceUtils';
import { dailyReportStrictProjection } from '../../healthEvidence/healthContext/dailyReportScopedReceipt';

/** Only the production DB owner can refresh an active generation's proof. The full
 * admitted payload/lineage/coverage and original deletion epoch remain immutable.
 * A changed mutation counter is acceptable only after a fresh, stable read proves
 * exact equivalence. No successful-validation token is reused across reads. */
export function createDailyReportSnapshotRefresh(
  database: SqlDatabase,
  original: DailyReportSnapshotResult,
  calendar: DailyReportCalendarWindow,
  scope: EvidenceCandidateScope,
  scopedOwner?: ReturnType<typeof createDailyScopedSnapshotOwner>,
) {
  const expected = dailyReportStrictProjection(original);
  // Only for failure classification: a global deletion fence is not positive evidence that an admitted record changed. The strict authority check below still includes it.
  const expectedEvidence = dailyReportStrictProjection(original, false);
  const scopeIdentity = stableJson([calendar, scope]);
  const omission = dailyDocumentOmissionFor(original);
  const inspect = async (
    signal: AbortSignal,
    transaction?: SqlExecutor,
    publication = false,
  ) => {
    if (signal.aborted || stableJson([calendar, scope]) !== scopeIdentity)
      return { status: 'retired' as const };
    // A minted scope can only revalidate through its actual original witness;
    // strict equality is never a fallback for a retired/unknown witness.
    if (scopedOwner?.has(original)) {
      const proof = await scopedOwner.inspect(
        original,
        calendar,
        scope,
        signal,
        transaction,
        publication ? omission : undefined,
      );
      return proof ?? { status: 'unavailable' as const };
    }
    const current = await readDailyReportSnapshot(
      database,
      calendar,
      scope,
      signal,
      transaction,
      publication ? omission : undefined,
    );
    // Native direct writes can interleave with a read transaction. Check after its
    // commit, without throwing inside it and rolling back somebody else's write.
    const generation = await readHealthContextGeneration(
      transaction ?? database,
    );
    if (signal.aborted || stableJson([calendar, scope]) !== scopeIdentity)
      return { status: 'retired' as const };
    if (
      generation.mutationGeneration !==
        current.sourceSnapshot.mutationGeneration ||
      generation.deletionGeneration !==
        current.sourceSnapshot.deletionGeneration
    )
      return { status: 'unavailable' as const };
    return dailyReportStrictProjection(current) === expected
      ? { status: 'equivalent' as const, snapshot: current }
      : {
          status: 'mismatch' as const,
          snapshot: current,
          relevantChange:
            dailyReportStrictProjection(current, false) !== expectedEvidence,
        };
  };
  const read = async (signal: AbortSignal) => {
    // Called only by the existing pre-dispatch restart. Fresh admission must
    // arm a new exact witness before any model receives the changed snapshot.
    if (scopedOwner) return scopedOwner.read(calendar, scope, signal);
    const result = await inspect(signal);
    return 'snapshot' in result ? result.snapshot : null;
  };
  return Object.assign(
    async (signal: AbortSignal, transaction?: SqlExecutor) => {
      const result = await inspect(signal, transaction);
      return result.status === 'equivalent' ? result.snapshot : null;
    },
    {
      read,
      inspect,
      // A report can only cite what was dispatched. Re-read every required and
      // previously admitted source, but do not introduce a previously omitted
      // optional inventory into an already completed report.
      inspectAfterDispatch: (signal: AbortSignal, transaction?: SqlExecutor) =>
        inspect(signal, transaction, true),
    },
  );
}
