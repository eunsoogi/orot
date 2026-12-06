import type { SqlDatabase } from '@orot/storage';
import { readOverviewDailyHead } from './dailyReportOverviewHead';
import { readDailyReportPresentation } from './dailyReportPresentation';
import type { DailyReportLookup } from './dailyReportStorageTypes';

/** The display lookup: one head probe and one saved-row read, never the
 * strict lookup and never a reread. Each read is one committed state, so a
 * write that overlaps it changes nothing here; a later change reaches the
 * display through its own notice. No saved report is empty (`missing`);
 * cancellation and a failed or undecodable saved read are errors. */
export async function readDailyPresentationLookup(
  database: SqlDatabase,
  key: string,
  signal?: AbortSignal,
): Promise<DailyReportLookup> {
  const live = () => !signal?.aborted;
  if (!live()) return { status: 'error' };
  const status = await readOverviewDailyHead(database, key, live);
  if (!live()) return { status: 'error' };
  if (status) return { status };
  const saved = await readDailyReportPresentation(database, key);
  if (!live()) return { status: 'error' };
  return saved ?? { status: 'missing' };
}
