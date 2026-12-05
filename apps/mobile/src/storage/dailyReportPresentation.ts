import type { SqlDatabase } from '@orot/storage';
import { calendarAccessWithdrawn } from './calendarAccessRecord';
import { parseDailyReportLineage } from './dailyReportLineage';
import { selectActiveReport } from './dailyReportStorageLookup';
import type { DailyReportLookup } from './dailyReportStorageTypes';
import { validateDailyReportCompletion } from './dailyReportValidation';

/** The saved daily report for display, exactly as committed. Sources and the
 * Calendar were checked when it was saved; record changes invalidate it on
 * write. Only that durable invalidation and the stored Calendar access apply.
 * Returns undefined when the head cannot be read, so the caller falls back. */
export async function readDailyReportPresentation(
  database: SqlDatabase,
  key: string,
): Promise<DailyReportLookup | undefined> {
  try {
    let result: DailyReportLookup | undefined;
    await database.transaction(async tx => {
      const chosen = await selectActiveReport(tx, key);
      if (chosen.status !== 'candidate') return;
      const stale = {
        status: 'stale',
        runId: chosen.runId,
        revision: chosen.revision,
        sourceStatus: 'stale',
      } as const;
      if (chosen.invalid) {
        result = stale;
        return;
      }
      const saved = JSON.parse(chosen.raw);
      const checked = validateDailyReportCompletion(saved.context, {
        status: 'completed',
        report: saved.report,
      });
      const lineage =
        checked && parseDailyReportLineage(checked.context, saved.lineage);
      if (!checked || !lineage || checked.context.identity.key !== key) return;
      if (checked.context.systemCalendar && (await calendarAccessWithdrawn(tx)))
        result = stale;
      else
        result = {
          status: 'saved',
          runId: chosen.runId,
          revision: chosen.revision,
          lineage,
          ...checked,
        };
    });
    return result;
  } catch {
    return undefined;
  }
}
