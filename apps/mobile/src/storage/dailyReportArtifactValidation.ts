import { beginReportCalendarProof } from './reportCalendarTransactionTiming';
import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';
import {
  openReportCalendarGuard,
  revalidateReportCalendarSnapshot,
} from '../aiFeatures/integration/dailyReportSystemCalendar';
import {
  dailyReportCalendarInvalidated,
  invalidateDailyReportRun,
} from './dailyReportInvalidation';
import { storedCalendarAccessWithdrawn } from './calendarAccessRecord';
import type { ManualHistoryRepository, SqlExecutor } from '@orot/storage';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import { assertRetainedRecordsCurrent } from './retainedRecordFreshness';
import { parseDailyReportLineage } from './dailyReportLineage';
import { validateDailyReportCompletion } from './dailyReportValidation';
import { visibleSummary } from './symptomSummaryQuarantine';
import { decodeSavedDailyReport } from './dailyReportSavedDecode';
import { activeDailyBodyAdmission } from './savedReportBodyAdmission';

/** Decode the active saved run without checking its sources. */
async function readActiveDailyReportRun(
  tx: SqlExecutor,
  id: string,
  display = false,
) {
  const row = (
    await tx.execute(
      `SELECT r.result_json, h.revision, h.identity_key FROM symptom_summary_runs r JOIN daily_report_heads h ON h.active_run_id = r.id AND h.deleted = 0 JOIN daily_report_revisions d ON d.run_id = r.id AND d.identity_key = h.identity_key AND d.revision = h.revision WHERE r.id = ? AND (${activeDailyBodyAdmission({ display, identity: 'd.identity_key' })})${display ? '' : ` AND ${visibleSummary} AND NOT EXISTS (SELECT 1 FROM conversation_invalid_summaries i WHERE i.id = r.id)`}`,
      [id],
    )
  ).rows[0];
  if (typeof row?.result_json !== 'string' || typeof row.revision !== 'number')
    return null;
  let raw: { context?: unknown; report?: unknown; lineage?: unknown };
  try {
    raw = JSON.parse(row.result_json);
  } catch {
    return null;
  }
  if (display) {
    const saved = decodeSavedDailyReport(raw, row.identity_key);
    return saved && { ...saved, revision: row.revision };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const checked = validateDailyReportCompletion(raw.context, {
    status: 'completed',
    report: raw.report,
  });
  if (!checked || checked.context.identity.key !== row.identity_key)
    return null;
  const lineage = parseDailyReportLineage(checked.context, raw.lineage);
  return lineage ? { checked, lineage, revision: row.revision } : null;
}

export const exactSavedDailyReport = (
  id: string,
  {
    checked,
    lineage,
    revision,
  }: NonNullable<Awaited<ReturnType<typeof readActiveDailyReportRun>>>,
) => ({
  ...checked,
  lineage,
  runId: id,
  revision,
  fingerprint: fingerprint({
    runId: id,
    revision,
    context: checked.context,
    report: checked.report,
    lineage,
  }),
});

/** A saved daily report as committed, for display only. */
export async function readSavedDailyReportArtifact(
  tx: SqlExecutor,
  id: string,
) {
  const run = await readActiveDailyReportRun(tx, id, true);
  return run ? exactSavedDailyReport(id, run) : null;
}

/** Strict saved metadata only, for offering a lazy source gesture. This does
 * not read the original evidence or grant permission to open it. */
export async function readDailyReportSourceCandidate(
  tx: SqlExecutor,
  id: string,
) {
  const run = await readActiveDailyReportRun(tx, id);
  return run ? exactSavedDailyReport(id, run) : null;
}

type CalendarGuard = Extract<
  Awaited<ReturnType<typeof openReportCalendarGuard>>,
  { status: 'ready' }
>['guard'];

/** Validate the active pointer and every retained source in one database
 * snapshot. Calendar access only governs reading the Calendar again: after
 * withdrawal a report saved with access stays the basis as saved, with no
 * Calendar read once the withdrawal is stored. Only a positive change
 * observed with access invalidates; temporary unreadability fails closed. */
export async function validateDailyReportArtifact(
  tx: SqlExecutor,
  id: string,
  history: ManualHistoryRepository,
  propagateOperationalErrors = false,
) {
  const run = await readActiveDailyReportRun(tx, id);
  if (!run) return null;
  const { checked, lineage } = run;
  const bound = !!checked.context.systemCalendar;
  let guard: CalendarGuard | undefined;
  if (!bound || !(await storedCalendarAccessWithdrawn(tx))) {
    const acquisition = beginReportCalendarProof(tx, bound);
    let opened;
    try {
      opened = await openReportCalendarGuard(checked.context);
    } finally {
      acquisition?.();
    }
    if (opened.status === 'ready') guard = opened.guard;
    else if (opened.status !== 'withdrawn') {
      if (dailyReportCalendarInvalidated(opened.status))
        await invalidateDailyReportRun(tx, id);
      else if (propagateOperationalErrors)
        throw new Error('The saved Daily Calendar source could not be read.');
      return null;
    }
  }
  try {
    await assertRetainedRecordsCurrent(
      tx,
      lineage.map(item => ({
        kind: item.kind,
        id: item.localId,
        revision: item.revision,
      })),
      history,
    );
    if (guard) {
      const proof = beginReportCalendarProof(tx, bound);
      let status;
      try {
        status = await revalidateReportCalendarSnapshot(guard);
      } finally {
        proof?.();
      }
      if (status !== 'ready' && status !== 'withdrawn') {
        if (dailyReportCalendarInvalidated(status))
          await invalidateDailyReportRun(tx, id);
        else if (propagateOperationalErrors)
          throw new Error('The saved Daily Calendar source could not be read.');
        return null;
      }
    }
    return exactSavedDailyReport(id, run);
  } catch (error) {
    if (
      propagateOperationalErrors &&
      !(error instanceof RetainedSourceInvalidError)
    )
      throw error;
    return null;
  } finally {
    guard?.dispose();
  }
}
