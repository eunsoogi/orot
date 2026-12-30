import type { SqlExecutor } from '@orot/storage';
import { withDailyReportHistoricalDisplay } from './dailyReportHistoricalDispatch';
import type { DailyReportContext } from '@orot/domain';
import {
  dailyScopedSnapshotIssued,
  dailyScopedSnapshotStillOwned,
  issueDailyScopedWriterReceipt,
} from '../../healthEvidence/healthContext/dailyReportScopedProofRegistry';
import type { DailyReportSnapshotResult } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import type {
  DailyReportRunInput,
  DailyReportFailureCode,
} from './dailyReportTypes';
import { reportDailyModelDiagnostic } from './dailyReportFailureDiagnostics';
import {
  refreshedCandidate,
  type ContextCandidate,
  type LocalReproof,
} from './dailyReportSaveReproof';

/** Preserve the ordinary final save fences. Only a persistence error can stage an
 * already validated result; stale/deleted/cancelled outputs are never recoverable.
 * A stale save happens after model dispatch and requires a new explicit request. */
export async function persistDailyReportCandidate(
  input: DailyReportRunInput,
  candidate: ContextCandidate,
  calendar: DailyReportCalendarWindow,
  signal: AbortSignal,
  proof: LocalReproof,
): Promise<
  | {
      status: 'saved' | 'reused';
      context: DailyReportContext;
      publicationCurrent: () => boolean;
    }
  | { status: 'failed'; code: DailyReportFailureCode }
> {
  const scoped = dailyScopedSnapshotIssued(proof.initialSnapshot);
  const save = async (
    value: ContextCandidate,
    saveSignal: AbortSignal,
    options?: Parameters<typeof input.storage.save>[2],
  ): ReturnType<typeof input.storage.save> => {
    try {
      return await input.storage.save(
        withDailyReportHistoricalDisplay(input, value),
        saveSignal,
        {
          ...options,
          ...(proof.additionalCurrent
            ? { additionalCurrent: proof.additionalCurrent }
            : {}),
          ...(scoped
            ? {
                liveScopedReproof: async (tx: SqlExecutor) => {
                  let snapshot: DailyReportSnapshotResult | undefined;
                  const refreshed = await refreshedCandidate(
                    value,
                    calendar,
                    saveSignal,
                    proof,
                    tx,
                    input.conversationSupplement,
                    latest => {
                      snapshot = latest;
                    },
                  );
                  if (!refreshed || !snapshot) return null;
                  return (
                    issueDailyScopedWriterReceipt(
                      snapshot,
                      tx,
                      refreshed.context.sourceSnapshot.revision,
                    ) ?? null
                  );
                },
              }
            : {}),
        },
      );
    } catch {
      return saveSignal.aborted ? { status: 'cancelled' } : { status: 'error' };
    }
  };
  const owner = proof.dispatchWitness;
  const current = () =>
    proof.current() &&
    owner.isCurrent() &&
    dailyScopedSnapshotStillOwned(proof.initialSnapshot);
  const canRefresh = () =>
    owner.isCurrent() &&
    (proof.selected.remoteProcessing ||
      proof.selected.onDeviceSelectionWitness?.isCurrent() === true);
  let saved = await save(candidate, signal, {
    current,
    ...(proof.refresh && canRefresh()
      ? { mutationReproof: true as const }
      : {}),
  });
  if (saved.refreshedContext)
    candidate = { ...candidate, context: saved.refreshedContext };
  let reproved = false;
  if (saved.status === 'stale' && saved.mutationOnly && canRefresh()) {
    const retry = new AbortController();
    const abort = () => retry.abort();
    const checkSelection = () => {
      if (!owner.isCurrent()) abort();
    };
    signal.addEventListener('abort', abort, { once: true });
    let release = () => {};
    try {
      release = owner.subscribe(checkSelection);
      if (signal.aborted) abort();
      checkSelection();
      const refreshed = await refreshedCandidate(
        candidate,
        calendar,
        retry.signal,
        proof,
        undefined,
        input.conversationSupplement,
      );
      if (refreshed && !retry.signal.aborted && proof.current()) {
        candidate = refreshed;
        reproved = true;
        // The normal transaction still verifies native Calendar, sources, deletion and the active head.
        saved = await save(candidate, retry.signal, {
          current,
          refreshInsideSave: async transaction => {
            const rechecked = await refreshedCandidate(
              refreshed,
              calendar,
              retry.signal,
              proof,
              transaction,
              input.conversationSupplement,
            );
            if (!rechecked) return null;
            const { mutationGeneration, revision } =
              rechecked.context.sourceSnapshot;
            return { mutationGeneration, revision };
          },
        });
        if (saved.refreshedContext)
          candidate = { ...candidate, context: saved.refreshedContext };
      }
    } finally {
      release();
      signal.removeEventListener('abort', abort);
      abort();
    }
  }
  input.deadlineContext.stage = 'workflow';
  if (saved.status === 'saved' || saved.status === 'reused')
    return {
      status: saved.status,
      context: candidate.context,
      publicationCurrent: () => !signal.aborted && current(),
    };
  if (!input.deadlineContext.timedOut)
    reportDailyModelDiagnostic(
      'persistence',
      signal.aborted || saved.status === 'cancelled' ? 'cancelled' : 'failed',
    );
  if (saved.status === 'error' && !signal.aborted && !reproved && current()) {
    // Metadata is discovered later by an explicit local-save UI. Failure here
    // never claims recoverability or hides the original persistence error.
    try {
      await input.stageRecovery?.(candidate, calendar, candidate.runId, signal);
    } catch {
      /* Original failure remains. */
    }
  }
  const code: DailyReportFailureCode =
    signal.aborted || saved.status === 'cancelled'
      ? 'cancelled'
      : saved.status === 'stale' || saved.status === 'unconfirmed'
        ? 'source_unconfirmed_after_dispatch'
        : saved.status === 'deleted'
          ? 'source_unavailable'
          : 'persistence_failed';
  return { status: 'failed' as const, code };
}
