import {
  publishDailyReportPending,
  cancelDailyReportPending,
} from './dailyReportPendingPublication';
import { parseDailyRecoveryCandidate as parseCandidate } from './dailyReportRecoveryCandidate';
import type { SqlDatabase } from '@orot/storage';
import { stableJson } from '../aiFeatures/integration/evidenceUtils';
import { createDailyReportStorage } from './dailyReportStorage';
import { validateDailyReportSave } from './dailyReportLineage';
import { readClearGeneration } from './conversationGeneration';
import { setupDailyReportPending } from './dailyReportPendingSchema';
import type { DailyReportSave } from './dailyReportStorageTypes';
import {
  currentDailyRecoveryOwner as current,
  type DailyReportRecoveryWitness,
} from './dailyReportRecoveryWitness';
export type { DailyReportRecoveryWitness } from './dailyReportRecoveryWitness';
const unavailable = { status: 'unavailable' as const };
/** Local recovery retains only validated final output in the caller's encrypted database.
 * Repository transactions serialize writes; raw concurrent writes retain the underlying save contract. */
export function createDailyReportLocalRecovery(database: SqlDatabase) {
  const storage = createDailyReportStorage(database);
  async function ensure(candidate?: DailyReportSave) {
    if (candidate) {
      const checked = validateDailyReportSave(candidate)!;
      await storage.lookup(checked.context.identity);
    }
    await database.transaction(setupDailyReportPending);
  }
  async function cancel(runId: string) {
    await ensure();
    await cancelDailyReportPending(database, runId);
  }
  function matches(
    candidate: DailyReportSave,
    witness: DailyReportRecoveryWitness,
  ) {
    const checked = validateDailyReportSave(candidate);
    return (
      !!checked &&
      witness.identity.authorizationRevision.trim().length > 0 &&
      checked.context.identity.key === witness.identity.key &&
      checked.context.provider.providerId === witness.identity.providerId &&
      checked.context.provider.modelId === witness.identity.modelId
    );
  }
  async function stageCandidate(
    value: unknown,
    witness: DailyReportRecoveryWitness,
    signal: AbortSignal,
    clearGeneration?: number | null,
  ) {
    let candidate: DailyReportSave | null = null;
    try {
      candidate = parseCandidate(JSON.parse(JSON.stringify(value)));
    } catch {
      return unavailable;
    }
    if (!candidate || !matches(candidate, witness) || !current(witness, signal))
      return unavailable;
    await ensure(candidate);
    let cancellation: Promise<void> | undefined;
    const invalidate = () => {
      cancellation ??= cancelDailyReportPending(database, candidate.runId);
      cancellation.catch(() => {}); // Observed again in finally; no unhandled rejection.
    };
    signal.addEventListener('abort', invalidate, { once: true });
    if (signal.aborted) invalidate();
    try {
      if (!current(witness, signal)) return unavailable;
      await database.transaction(async tx => {
        if (
          clearGeneration !== undefined &&
          (await readClearGeneration(tx)) !== clearGeneration
        )
          return;
        const head = (
          await tx.execute(
            'SELECT active_run_id, deleted FROM daily_report_heads WHERE identity_key = ?',
            [witness.identity.key],
          )
        ).rows[0];
        if (
          candidate.mode.kind === 'initial'
            ? !!head
            : !head ||
              head.deleted === 1 ||
              (head.active_run_id ?? null) !== candidate.mode.expectedRunId
        )
          return;
        await tx.execute(
          'INSERT OR IGNORE INTO daily_report_pending VALUES (?, ?, ?, ?)',
          [
            candidate.runId,
            witness.identity.key,
            JSON.stringify(candidate),
            stableJson(witness.identity),
          ],
        );
      });
      if (!current(witness, signal)) {
        await cancel(candidate.runId);
        return unavailable;
      }
      const published = await publishDailyReportPending(
        database,
        candidate,
        witness.identity,
        () => current(witness, signal),
      );
      if (!current(witness, signal)) {
        await cancel(candidate.runId);
        return unavailable;
      }
      return published ? { status: 'staged' as const } : unavailable;
    } catch {
      return unavailable;
    } finally {
      signal.removeEventListener('abort', invalidate);
      await cancellation;
    }
  }
  async function stage(
    value: unknown,
    witness: DailyReportRecoveryWitness,
    signal: AbortSignal,
    clearGeneration?: number | null,
  ) {
    const child = new AbortController();
    const abort = () => child.abort();
    signal.addEventListener('abort', abort, { once: true });
    let stop = () => {};
    try {
      stop = witness.subscribeInvalidation(abort);
      if (!current(witness, signal)) abort();
      return await stageCandidate(
        value,
        witness,
        child.signal,
        clearGeneration,
      );
    } finally {
      stop();
      signal.removeEventListener('abort', abort);
    }
  }
  async function resume(
    runId: string,
    witness: DailyReportRecoveryWitness,
    signal: AbortSignal,
  ) {
    await ensure();
    const clearGeneration = await readClearGeneration(database);
    const row = (
      await database.execute(
        'SELECT candidate_json, owner_json FROM daily_report_pending JOIN daily_report_pending_publication USING(run_id) WHERE run_id = ?',
        [runId],
      )
    ).rows[0];
    if (typeof row?.candidate_json !== 'string') return unavailable;
    let candidate: DailyReportSave | null = null;
    try {
      candidate = parseCandidate(JSON.parse(row.candidate_json));
    } catch {
      /* Invalid local bytes never authorize recovery. */
    }
    if (
      !candidate ||
      candidate.runId !== runId ||
      row.owner_json !== stableJson(witness.identity) ||
      !matches(candidate, witness) ||
      !current(witness, signal)
    ) {
      await cancel(runId);
      return unavailable;
    }
    const child = new AbortController();
    const abort = () => child.abort();
    signal.addEventListener('abort', abort, { once: true });
    let stop = () => {};
    let result: Awaited<ReturnType<typeof storage.save>>;
    try {
      stop = witness.subscribeInvalidation(abort);
      if (!current(witness, signal)) abort();
      result = await storage.save(candidate, child.signal, clearGeneration);
    } finally {
      stop();
      signal.removeEventListener('abort', abort);
      if (child.signal.aborted || !current(witness, signal))
        await cancel(runId);
    }
    // Operational save failures retain the only candidate for an explicit retry.
    if (
      result.status === 'error' &&
      !child.signal.aborted &&
      current(witness, signal)
    ) {
      // Recheck the head and the live owner before advertising another local attempt.
      if (
        (await stage(candidate, witness, signal, clearGeneration)).status ===
        'staged'
      )
        return { status: 'retryable' as const };
    }
    await cancel(runId);
    return !child.signal.aborted &&
      current(witness, signal) &&
      (result.status === 'saved' || result.status === 'reused')
      ? result
      : unavailable;
  }
  return { stage, resume, cancel };
}
