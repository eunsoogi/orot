import type { CalendarRangeSnapshot } from '../calendar/calendarRangeSnapshot';
import {
  beginReportCalendarProof,
  reportCalendarTransaction,
} from './reportCalendarTransactionTiming';
import {
  DailyReportIdentitySchema,
  type DailyReportIdentity,
} from '@orot/domain';
import type {
  SqlDatabase,
  SqlExecutor,
  ManualHistoryRepository,
} from '@orot/storage';
import {
  openReportCalendarCandidate,
  revalidateReportCalendarSnapshot,
  type ReportCalendarReader,
} from '../aiFeatures/integration/dailyReportSystemCalendar';
import { validateDailyReportCompletion } from './dailyReportValidation';
import { parseDailyReportLineage } from './dailyReportLineage';
import {
  dailyReportCalendarInvalidated,
  dailyReportSourcesChanged,
  invalidateDailyReportRun,
  type DailyReportCalendarCheckStatus,
} from './dailyReportInvalidation';
import { readDailyPresentationLookup } from './dailyReportPresentationLookup';
import { storedCalendarAccessWithdrawn } from './calendarAccessRecord';
import { summaryCatalogRevisions } from './summaryCatalogRevisions';
import { visibleSummary } from './symptomSummaryQuarantine';
import type { DailyReportLookup } from './dailyReportStorageTypes';

export async function selectActiveReport(
  tx: SqlExecutor,
  key: string,
  withCatalogRevision = false,
) {
  const catalogRevision = withCatalogRevision
    ? `COALESCE((SELECT revision FROM ${summaryCatalogRevisions} WHERE summary_id=r.id),0)`
    : 'NULL';
  // Pin the head and its exact visible body in one SQLite statement. A
  // quarantined or absent body must still read as deleted, not missing.
  const row = (
    await tx.execute(
      `SELECT h.active_run_id, h.revision, h.deleted, r.result_json,
        ${catalogRevision} AS catalog_revision,
        EXISTS (SELECT 1 FROM conversation_invalid_summaries i WHERE i.id = r.id) AS invalid
        FROM daily_report_heads h
        LEFT JOIN symptom_summary_runs r ON r.id = h.active_run_id
          AND h.deleted IS NOT 1 AND typeof(h.active_run_id) = 'text' AND ${visibleSummary}
        WHERE h.identity_key = ?`,
      [key],
    )
  ).rows[0];
  if (!row) return { status: 'missing' as const };
  if (
    row.deleted === 1 ||
    typeof row.active_run_id !== 'string' ||
    typeof row.result_json !== 'string'
  )
    return { status: 'deleted' as const };
  if (typeof row.revision !== 'number') return { status: 'error' as const };
  return {
    status: 'candidate' as const,
    runId: row.active_run_id,
    revision: row.revision,
    catalogRevision: row.catalog_revision,
    raw: row.result_json,
    invalid: row.invalid === 1,
  };
}

/** Native Calendar sampling does not occupy the shared database queue before
 * the exact saved report has been readmitted. The last proof still does. */
export function dailyReportStorageLookup(
  database: SqlDatabase,
  manualHistory: ManualHistoryRepository,
  ensure: () => Promise<void>,
  calendarReader?: ReportCalendarReader,
) {
  const transaction = (work: Parameters<SqlDatabase['transaction']>[0]) =>
    reportCalendarTransaction(database, 'report_calendar_daily', work);
  return async function lookup(
    identity: DailyReportIdentity,
    signal?: AbortSignal,
    mode?: 'overview-presentation' | 'saved-source',
  ): Promise<DailyReportLookup> {
    if (signal?.aborted) return { status: 'error' };
    const parsed = DailyReportIdentitySchema.safeParse(identity);
    if (!parsed.success) return { status: 'error' };
    const key = parsed.data.key;
    const lease: { current: CalendarRangeSnapshot | null } = { current: null };
    // Withdrawn Calendar access governs only reading the Calendar again: a
    // report saved with access stays as saved, never re-read or invalidated.
    let asSaved = false;
    try {
      // Display reads saved values only; it never falls back to this
      // strict lookup, whatever the saved read finds.
      if (mode === 'overview-presentation')
        return await readDailyPresentationLookup(database, key, signal);
      if (signal?.aborted) return { status: 'error' };
      await ensure();
      let result: DailyReportLookup = { status: 'error' };
      const state: { finish?: () => Promise<void> } = {};
      await transaction(async tx => {
        if (signal?.aborted) return;
        const chosen = await selectActiveReport(tx, key);
        if (chosen.status !== 'candidate') {
          result = chosen;
          return;
        }
        const saved = JSON.parse(chosen.raw);
        const checked = validateDailyReportCompletion(saved.context, {
          status: 'completed',
          report: saved.report,
        });
        const lineage =
          checked && parseDailyReportLineage(checked.context, saved.lineage);
        if (!checked || !lineage || checked.context.identity.key !== key)
          return;
        const binding = checked.context.systemCalendar;
        const readmitted = async (owner: SqlExecutor) => {
          const current = await selectActiveReport(owner, key);
          if (current.status === 'deleted') result = current;
          // Never authorize a replacement revision using the old lease.
          return current.status === 'candidate' &&
            current.runId === chosen.runId &&
            current.revision === chosen.revision &&
            current.raw === chosen.raw
            ? current
            : undefined;
        };
        const finish = async (owner: SqlExecutor, invalid: boolean) => {
          if (signal?.aborted) return;
          let calendarStatus: DailyReportCalendarCheckStatus = !binding
            ? 'ready'
            : asSaved
              ? 'withdrawn'
              : 'invalid';
          if (binding && !invalid && lease.current) {
            const proof = beginReportCalendarProof(owner, true);
            try {
              calendarStatus = await revalidateReportCalendarSnapshot(
                lease.current,
                signal,
              );
            } finally {
              proof?.();
            }
            // Access withdrawn during this proof ends sync; it is no change.
            if (calendarStatus === 'withdrawn') asSaved = true;
            if (signal?.aborted) return;
            // The installed driver permits direct same-connection dispatch
            // while a transaction callback waits. Readmit after the native
            // await, before any retained source can become publishable.
            const latest = await readmitted(owner);
            if (!latest) return;
            invalid = latest.invalid;
          }
          if (signal?.aborted) return;
          const sourceStatus = await dailyReportSourcesChanged(
            owner,
            invalid,
            lineage,
            manualHistory,
          );
          if (signal?.aborted) return;
          if (
            calendarStatus === 'ready' &&
            binding &&
            !asSaved &&
            !lease.current?.isCurrent()
          )
            calendarStatus = 'unavailable';
          if (
            sourceStatus !== 'current' ||
            dailyReportCalendarInvalidated(calendarStatus)
          ) {
            await invalidateDailyReportRun(owner, chosen.runId);
            result = {
              status: 'stale',
              runId: chosen.runId,
              revision: chosen.revision,
              sourceStatus: sourceStatus === 'deleted' ? 'deleted' : 'stale',
            };
            return;
          }
          // A transient Calendar failure masks this read, but does not revoke
          // an otherwise unchanged durable report.
          if (calendarStatus === 'unavailable') return;
          result = {
            status: 'saved',
            runId: chosen.runId,
            revision: chosen.revision,
            lineage,
            ...checked,
          };
        };
        // A saved link checks the exact local revision and records only.
        // Only a new use consults Calendar access or starts a range proof.
        asSaved =
          !!binding &&
          !chosen.invalid &&
          (mode === 'saved-source' ||
            (await storedCalendarAccessWithdrawn(tx)));
        if (!binding || chosen.invalid || asSaved) {
          await finish(tx, chosen.invalid);
          return;
        }
        state.finish = async () => {
          const candidate = await openReportCalendarCandidate(
            binding,
            calendarReader,
            signal,
          );
          if (candidate.status === 'ready') lease.current = candidate.snapshot;
          // Access lost before the record stored it: also kept as saved.
          if (candidate.status === 'withdrawn') asSaved = true;
          if (signal?.aborted || candidate.status === 'unavailable') return;
          await transaction(async final => {
            const current = await readmitted(final);
            if (!current) return;
            await finish(final, current.invalid);
          });
        };
      });
      if (signal?.aborted) return { status: 'error' };
      await state.finish?.();
      if (signal?.aborted) return { status: 'error' };
      const completed = result as DailyReportLookup;
      if (
        completed.status === 'saved' &&
        completed.context.systemCalendar &&
        !asSaved &&
        !lease.current?.isCurrent()
      ) {
        // A notification after the last proof blocks publication but does
        // not prove that this saved report's own Calendar range changed.
        return { status: 'error' };
      }
      return completed;
    } catch {
      return { status: 'error' };
    } finally {
      lease.current?.dispose();
    }
  };
}
