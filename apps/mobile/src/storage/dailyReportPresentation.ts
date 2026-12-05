import type { SqlDatabase } from '@orot/storage';
import { calendarAccessWithdrawn } from './calendarAccessRecord';
import { selectActiveReport } from './dailyReportStorageLookup';
import type { DailyReportLookup } from './dailyReportStorageTypes';
import { decodeSavedDailyReport } from './dailyReportSavedDecode';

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
      // Shown as saved: no generated-content, citation or lineage check.
      const saved = decodeSavedDailyReport(JSON.parse(chosen.raw), key);
      if (!saved) return;
      const { checked, lineage } = saved;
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
