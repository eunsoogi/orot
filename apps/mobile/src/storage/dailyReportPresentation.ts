import { rememberSavedReport } from './savedReportIdentity';
import { summaryCatalogRevisions } from './summaryCatalogRevisions';
import { reportOverviewRead } from './overviewReadDiagnostics';
import type { SqlDatabase } from '@orot/storage';
import { selectActiveReport } from './dailyReportStorageLookup';
import type { DailyReportLookup } from './dailyReportStorageTypes';
import { decodeSavedDailyReport } from './dailyReportSavedDecode';

/** The saved daily report for display, exactly as committed. Sources and the
 * Calendar were checked when it was saved; record changes invalidate it on
 * write. Only that durable invalidation applies: Calendar access governs only
 * reading the Calendar again, so a report saved with access stays shown.
 * A saved row that cannot be read or decoded is an error, never empty
 * (#3150): the create prompt must not stand in for a failed read. */
export async function readDailyReportPresentation(
  database: SqlDatabase,
  key: string,
): Promise<DailyReportLookup | undefined> {
  try {
    let result: DailyReportLookup | undefined;
    await database.transaction(async tx => {
      const chosen = await selectActiveReport(tx, key);
      if (chosen.status !== 'candidate') {
        result = chosen;
        return;
      }
      // A change marker set after saving is not shown: the report is shown
      // as saved. Deletions remove the run when they are written.
      // Shown as saved: no generated-content, citation or lineage check.
      const saved = decodeSavedDailyReport(JSON.parse(chosen.raw), key);
      if (!saved) {
        reportOverviewRead('daily_presentation', 'undecodable');
        result = { status: 'error' };
        return;
      }
      const { checked, lineage } = saved;
      result = {
        status: 'saved',
        runId: chosen.runId,
        revision: chosen.revision,
        lineage,
        ...checked,
      };
      // Older stores can display saved reports without the deletion schema.
      const metadata = await tx
        .execute(
          `SELECT COALESCE((SELECT revision FROM ${summaryCatalogRevisions} WHERE summary_id=?),0) AS revision`,
          [chosen.runId],
        )
        .catch(() => undefined);
      const row = metadata?.rows[0];
      if (
        typeof checked.report?.generatedAt === 'string' &&
        typeof row?.revision === 'number'
      )
        rememberSavedReport(checked.report, {
          database,
          id: chosen.runId,
          createdAt: checked.report.generatedAt,
          kind: 'daily_report',
          version: JSON.stringify([row.revision, key, chosen.revision]),
        });
    });
    return result;
  } catch (error) {
    reportOverviewRead('daily_presentation', { error });
    return { status: 'error' };
  }
}
