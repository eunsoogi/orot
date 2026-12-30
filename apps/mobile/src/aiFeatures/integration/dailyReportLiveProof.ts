import { stableJson } from './evidenceUtils';
import { observeDailyReportData } from './dailyReportDataDiagnostics';
import { reportDailyModelDiagnostic } from './dailyReportFailureDiagnostics';
import type { DailyReportSnapshotResult } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import type { prepareReportCalendar } from './dailyReportSystemCalendar';
import type {
  DailyReportRunInput,
  DailyReportServiceRequest,
} from './dailyReportTypes';

/** Invocation-local source proof. A changed scope or owner retires the entire
 * authorization; a transient read can re-prove only the same admitted facts. */
export function createDailyReportLiveProof(
  input: DailyReportRunInput,
  request: DailyReportServiceRequest,
  snapshot: DailyReportSnapshotResult,
  day: DailyReportCalendarWindow,
  external: Awaited<ReturnType<typeof prepareReportCalendar>> | undefined,
  currentOwner: () => boolean,
) {
  const refresh = input.prepareSnapshotRefresh?.(snapshot, day, request.scope);
  let proven = snapshot;
  let dispatched = false;
  let changed = false;
  const readCurrentSnapshot = async (signal: AbortSignal) => {
    if (!refresh)
      return input.data.readDailyReportSnapshot!(day, request.scope, signal);
    if (!dispatched) return refresh(signal);
    // A failed local read cannot establish that the admitted records changed.
    // Re-prove that exact scope with the same live owner, without re-running
    // the model, even when SQLite threw instead of returning an unstable sample.
    let proof: Awaited<ReturnType<typeof refresh.inspectAfterDispatch>>;
    try {
      proof = await refresh.inspectAfterDispatch(signal);
    } catch (error) {
      if (!currentOwner() || signal.aborted) throw error;
      proof = await refresh.inspectAfterDispatch(signal);
      changed ||=
        proof.status === 'mismatch' &&
        (!('relevantChange' in proof) || proof.relevantChange);
      return proof.status === 'equivalent' ? proof.snapshot : null;
    }
    if (proof.status === 'unavailable' && currentOwner() && !signal.aborted)
      proof = await refresh.inspectAfterDispatch(signal);
    changed ||=
      proof.status === 'mismatch' &&
      (!('relevantChange' in proof) || proof.relevantChange);
    return proof.status === 'equivalent' ? proof.snapshot : null;
  };
  const revalidate = (signal: AbortSignal) =>
    observeDailyReportData('daily_report_data_reproof', signal, async () => {
      input.deadlineContext.stage = 'source_read';
      reportDailyModelDiagnostic('data', 'started');
      if (!currentOwner() || signal.aborted) return false;
      let current: DailyReportSnapshotResult | null;
      let calendarCurrent: boolean;
      let supplementCurrent: boolean;
      try {
        // Distinct local authorities can be checked together after consent.
        // Their results are not transferable grants; both must still hold.
        [current, calendarCurrent, supplementCurrent] = await Promise.all([
          readCurrentSnapshot(signal),
          external?.snapshot.revalidate(signal) ?? Promise.resolve(true),
          input.conversationSupplement?.reprove() ?? Promise.resolve(true),
        ]);
      } catch (error) {
        if (!signal.aborted) reportDailyModelDiagnostic('data', 'failed');
        throw error;
      }
      reportDailyModelDiagnostic('data', 'completed');
      input.deadlineContext.stage = 'workflow';
      if (
        !currentOwner() ||
        !current ||
        signal.aborted ||
        !calendarCurrent ||
        !supplementCurrent ||
        input.conversationSupplement?.current() === false ||
        (external && !external.snapshot.isCurrent())
      )
        return false;
      if (
        !refresh &&
        (stableJson(current.sourceSnapshot) !==
          stableJson(snapshot.sourceSnapshot) ||
          stableJson(current.recipientProvenance ?? null) !==
            stableJson(snapshot.recipientProvenance ?? null))
      )
        return false;
      // No asynchronous check can keep a retired request current.
      if (!currentOwner() || signal.aborted) return false;
      proven = current;
      return true;
    });
  return {
    refresh,
    revalidate,
    get proven() {
      return proven;
    },
    get changed() {
      return changed;
    },
    get dispatched() {
      return dispatched;
    },
    markDispatch() {
      dispatched = true;
      input.deadlineContext.stage = 'provider';
    },
  };
}
