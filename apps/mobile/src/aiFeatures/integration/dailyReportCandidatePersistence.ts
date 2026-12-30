import { withDailyReportHistoricalDisplay } from './dailyReportHistoricalDispatch';
import type { DailyReportContext } from '@orot/domain';
import type { DailyReportSave } from '../../storage/dailyReportStorageTypes';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import type {
  DailyReportRunInput,
  DailyReportFailureCode,
} from './dailyReportTypes';
import { reportDailyModelDiagnostic } from './dailyReportFailureDiagnostics';

/** Save a validated result once. Only a persistence error can stage it for a
 * later local save; a deleted or cancelled output is never recoverable. */
export async function persistDailyReportCandidate(
  input: DailyReportRunInput,
  candidate: DailyReportSave & { context: DailyReportContext },
  calendar: DailyReportCalendarWindow,
  signal: AbortSignal,
): Promise<
  | { status: 'saved' | 'reused' }
  | { status: 'failed'; code: DailyReportFailureCode }
> {
  const { clearGeneration } = input;
  let status: Awaited<ReturnType<typeof input.storage.save>>['status'];
  try {
    ({ status } = await input.storage.save(
      withDailyReportHistoricalDisplay(input, candidate),
      signal,
      clearGeneration,
    ));
  } catch {
    status = 'error';
  }
  input.deadlineContext.stage = 'workflow';
  if (status === 'saved' || status === 'reused') return { status };
  const cancelled = signal.aborted || status === 'cancelled';
  if (!input.deadlineContext.timedOut)
    reportDailyModelDiagnostic(
      'persistence',
      cancelled ? 'cancelled' : 'failed',
    );
  if (status === 'error' && !cancelled) {
    // Metadata is discovered later by an explicit local-save UI. Failure here
    // never claims recoverability or hides the original persistence error.
    try {
      await input.stageRecovery?.(
        candidate,
        calendar,
        candidate.runId,
        signal,
        clearGeneration,
      );
    } catch {
      /* Original failure remains. */
    }
  }
  return {
    status: 'failed',
    code: cancelled
      ? 'cancelled'
      : status === 'deleted'
        ? 'source_unavailable'
        : 'persistence_failed',
  };
}
