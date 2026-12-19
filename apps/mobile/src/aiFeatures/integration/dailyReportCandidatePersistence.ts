import { attestDailyReportHistoricalDisplay } from '../../storage/dailyReportHistoricalDisplayProof';
import type { SqlExecutor } from '@orot/storage';
import type { DailyReportDispatchAuthority } from './dailyReportDispatchAuthority';
import type { DailyReportContext } from '@orot/domain';
import { createDailyReportContext } from '../../healthEvidence/healthContext/dailyReportContext';
import { validateDailyReportCompletion } from '../../storage/dailyReportValidation';
import { fingerprint } from './evidenceUtils';
import type { SelectedAiResolution } from './provider';
import type { DailyReportSave } from '../../storage/dailyReportStorageTypes';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import type {
  DailyReportRunInput,
  DailyReportFailureCode,
} from './dailyReportTypes';
import { reportDailyModelDiagnostic } from './dailyReportFailureDiagnostics';
import { observeDailyReportData } from './dailyReportDataDiagnostics';

type ContextCandidate = DailyReportSave & { context: DailyReportContext };
type SaveProof = NonNullable<
  ReturnType<NonNullable<DailyReportRunInput['prepareSnapshotRefresh']>>
>;
type LocalReproof = {
  closedMeasurementInput?: boolean;
  dispatchAuthority?: DailyReportDispatchAuthority;
  refresh?: SaveProof;
  current(): boolean;
  calendarCurrent?: (signal: AbortSignal) => Promise<boolean>;
  selected: Extract<SelectedAiResolution, { status: 'ready' }>;
};

/** Rebase only the proof token of an admitted candidate, never its result or lineage. */
async function refreshedCandidate(
  candidate: ContextCandidate,
  calendar: DailyReportCalendarWindow,
  signal: AbortSignal,
  proof: LocalReproof,
  transaction?: SqlExecutor,
): Promise<ContextCandidate | null> {
  // Storage holds and revalidates its own native Calendar lease for an atomic refresh.
  const calendarCurrent = transaction ? undefined : proof.calendarCurrent;
  try {
    if (!proof.refresh || signal.aborted || !proof.current()) return null;
    if (calendarCurrent && !(await calendarCurrent(signal))) return null;
    if (signal.aborted || !proof.current()) return null;
    const latest = await observeDailyReportData(
      'daily_report_data_save_reproof',
      signal,
      async () => {
        const status = await proof.refresh!.inspectAfterDispatch(
          signal,
          transaction,
        );
        return status.status === 'equivalent' ? status.snapshot : null;
      },
    );
    if (!latest || signal.aborted || !proof.current()) return null;
    if (calendarCurrent && !(await calendarCurrent(signal))) return null;
    if (signal.aborted || !proof.current()) return null;
    const original = candidate.context.sourceSnapshot;
    const token = latest.sourceSnapshot;
    if (
      token.deletionGeneration !== original.deletionGeneration ||
      token.mutationGeneration <= original.mutationGeneration
    )
      return null;
    const systemCalendar = candidate.context.systemCalendar;
    const context = createDailyReportContext(
      calendar,
      {
        ...original,
        mutationGeneration: token.mutationGeneration,
        revision: systemCalendar
          ? fingerprint({ local: token.revision, systemCalendar })
          : token.revision,
      },
      candidate.context.provider,
      systemCalendar,
    );
    return validateDailyReportCompletion(context, candidate.result)
      ? { ...candidate, context }
      : null;
  } catch {
    return null;
  }
}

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
  const save = async (
    value: ContextCandidate,
    saveSignal: AbortSignal,
    options?: Parameters<typeof input.storage.save>[2],
  ): ReturnType<typeof input.storage.save> => {
    try {
      const result = value.result;
      const proven =
        proof.closedMeasurementInput &&
        result &&
        typeof result === 'object' &&
        'report' in result
          ? {
              ...value,
              historicalDisplayProof: attestDailyReportHistoricalDisplay({
                runId: value.runId,
                context: value.context,
                report: result.report,
              }),
            }
          : value;
      return await input.storage.save(proven, saveSignal, options);
    } catch {
      return saveSignal.aborted ? { status: 'cancelled' } : { status: 'error' };
    }
  };
  const owner = proof.selected.remoteProcessing
    ? proof.dispatchAuthority?.witness
    : proof.selected.option.privacyBoundary === 'on-device'
      ? proof.selected.onDeviceSelectionWitness
      : undefined;
  const current = () => proof.current() && owner?.isCurrent() !== false;
  let saved = await save(candidate, signal, {
    current,
    ...(!input.links?.consulted && proof.refresh && owner?.isCurrent() === true
      ? { mutationReproof: true as const }
      : {}),
  });
  let reproved = false;
  if (
    saved.status === 'stale' &&
    saved.mutationOnly &&
    owner &&
    !input.links?.consulted
  ) {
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
  if (
    saved.status === 'error' &&
    !signal.aborted &&
    !reproved &&
    !input.links?.consulted
  ) {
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
