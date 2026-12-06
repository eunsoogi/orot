import { beginReportCalendarProof } from './reportCalendarTransactionTiming';
import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';
import { openReportCalendarGuard } from '../aiFeatures/integration/dailyReportSystemCalendar';
import { invalidateDailyReportRun } from './dailyReportInvalidation';
import type { ManualHistoryRepository, SqlExecutor } from '@orot/storage';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import { assertRetainedRecordsCurrent } from './retainedRecordFreshness';
import { parseDailyReportLineage } from './dailyReportLineage';
import { validateDailyReportCompletion } from './dailyReportValidation';
import { visibleSummary } from './symptomSummaryQuarantine';
import { decodeSavedDailyReport } from './dailyReportSavedDecode';

/** Decode the active saved run without checking its sources. Record
 * deletions already remove the run when they are written. */
async function readActiveDailyReportRun(
  tx: SqlExecutor,
  id: string,
  display = false,
) {
  const row = (
    await tx.execute(
      `SELECT r.result_json, h.revision, h.identity_key FROM symptom_summary_runs r JOIN daily_report_heads h ON h.active_run_id = r.id AND h.deleted = 0 JOIN daily_report_revisions d ON d.run_id = r.id AND d.identity_key = h.identity_key AND d.revision = h.revision WHERE r.id = ? AND ${visibleSummary}${display ? '' : ' AND NOT EXISTS (SELECT 1 FROM conversation_invalid_summaries i WHERE i.id = r.id)'}`,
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

const exact = (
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
  return run ? exact(id, run) : null;
}

/** Validate the active pointer and every retained source in one database
 * snapshot. `onCalendarWithdrawn` hears that it was not proven current only
 * because Calendar access was withdrawn. */
export async function validateDailyReportArtifact(
  tx: SqlExecutor,
  id: string,
  history: ManualHistoryRepository,
  propagateOperationalErrors = false,
  onCalendarWithdrawn?: () => void,
) {
  const run = await readActiveDailyReportRun(tx, id);
  if (!run) return null;
  const { checked, lineage } = run;
  const acquisition = beginReportCalendarProof(
    tx,
    !!checked.context.systemCalendar,
  );
  let opened;
  try {
    opened = await openReportCalendarGuard(checked.context);
  } finally {
    acquisition?.();
  }
  // Withdrawn Calendar access only ends Calendar sync. The report cannot be
  // proven current for new use, but it stays saved: nothing is invalidated,
  // so no saved visit question that cites it is removed.
  if (opened.status === 'withdrawn') {
    onCalendarWithdrawn?.();
    return null;
  }
  if (opened.status !== 'ready') {
    await invalidateDailyReportRun(tx, id);
    return null;
  }
  const { guard } = opened;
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
    const proof = beginReportCalendarProof(
      tx,
      !!checked.context.systemCalendar,
    );
    let current: boolean;
    let withdrawn = false;
    try {
      current =
        (await guard.revalidate(undefined, undefined, () => {
          withdrawn = true;
        })) && guard.isCurrent();
    } finally {
      proof?.();
    }
    if (withdrawn) {
      onCalendarWithdrawn?.();
      return null;
    }
    if (!current) {
      await invalidateDailyReportRun(tx, id);
      return null;
    }
    return exact(id, run);
  } catch (error) {
    if (
      propagateOperationalErrors &&
      !(error instanceof RetainedSourceInvalidError)
    )
      throw error;
    return null;
  } finally {
    guard.dispose();
  }
}
