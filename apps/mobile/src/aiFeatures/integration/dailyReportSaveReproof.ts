import type { LiveResultAuthority } from '@orot/agent-runtime';
import type { SqlExecutor } from '@orot/storage';
import type { DailyReportContext } from '@orot/domain';
import { createDailyReportContext } from '../../healthEvidence/healthContext/dailyReportContext';
import { validateDailyReportCompletion } from '../../storage/dailyReportValidation';
import { dailyReportRevision } from './dailyReportSupplement';
import {
  dailyScopedSnapshotIssued,
  sameDailyScopedSnapshotReceipt,
} from '../../healthEvidence/healthContext/dailyReportScopedProofRegistry';
import type { DailyReportSnapshotResult } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';
import type { SelectedAiResolution } from './provider';
import type { DailyReportSave } from '../../storage/dailyReportStorageTypes';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import type { DailyReportRunInput } from './dailyReportTypes';
import { observeDailyReportData } from './dailyReportDataDiagnostics';

export type ContextCandidate = DailyReportSave & {
  context: DailyReportContext;
};
type SaveProof = NonNullable<
  ReturnType<NonNullable<DailyReportRunInput['prepareSnapshotRefresh']>>
>;
export type LocalReproof = {
  /** Valid only during the shared graph terminal publication callback. */
  dispatchWitness: LiveResultAuthority;
  refresh?: SaveProof;
  initialSnapshot?: DailyReportSnapshotResult;
  current(): boolean;
  additionalCurrent?: (tx: SqlExecutor) => Promise<boolean>;
  calendarCurrent?: (signal: AbortSignal) => Promise<boolean>;
  selected: Extract<SelectedAiResolution, { status: 'ready' }>;
};

/** Rebase only the proof token of an admitted candidate, never its result or lineage. */
export async function refreshedCandidate(
  candidate: ContextCandidate,
  calendar: DailyReportCalendarWindow,
  signal: AbortSignal,
  proof: LocalReproof,
  transaction?: SqlExecutor,
  supplement?: DailyReportRunInput['conversationSupplement'],
  retainSnapshot?: (snapshot: DailyReportSnapshotResult) => void,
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
    const scoped = dailyScopedSnapshotIssued(proof.initialSnapshot);
    if (
      scoped
        ? !sameDailyScopedSnapshotReceipt(proof.initialSnapshot, latest) ||
          token.deletionGeneration < original.deletionGeneration ||
          token.mutationGeneration < original.mutationGeneration
        : token.deletionGeneration !== original.deletionGeneration ||
          token.mutationGeneration <= original.mutationGeneration
    )
      return null;
    const systemCalendar = candidate.context.systemCalendar;
    const context = createDailyReportContext(
      calendar,
      {
        ...original,
        mutationGeneration: token.mutationGeneration,
        deletionGeneration: token.deletionGeneration,
        revision: dailyReportRevision(
          token.revision,
          systemCalendar ? { binding: systemCalendar } : undefined,
          supplement,
        ),
      },
      candidate.context.provider,
      systemCalendar,
    );
    if (!validateDailyReportCompletion(context, candidate.result)) return null;
    retainSnapshot?.(latest);
    return { ...candidate, context };
  } catch {
    return null;
  }
}
