import type { SqlExecutor, SqlResult } from '@orot/storage';
import { versionsOfRemovedDays } from '../storage/dailyReportDayDeletion';
import type { RecentMaterialRow } from './catalog';
import type { GeneratedReportRow } from './types';
import { rememberRecentSummaryStamp } from './catalogRowOwner';

/** Mark the closed Daily versions that only the person's deletion can remove. */
export async function markRemovedDayVersions(
  database: SqlExecutor,
  rows: readonly RecentMaterialRow[],
): Promise<readonly RecentMaterialRow[]> {
  const closed = rows.flatMap(row =>
    row.origin === 'summary' && row.kind === 'daily_report' && row.unavailable
      ? [row.id]
      : [],
  );
  if (!closed.length) return rows;
  const removable = await versionsOfRemovedDays(database, closed);
  return rows.map(row =>
    row.origin === 'summary' && removable.has(row.id)
      ? { ...row, removedDayVersion: true as const }
      : row,
  );
}

/** Project catalog metadata only; the admitted row can carry a private revision stamp. */
export function catalogRows(
  rows: SqlResult['rows'],
  feed: boolean,
  forRemoval?: boolean,
): readonly RecentMaterialRow[] {
  return rows
    .filter(
      r =>
        typeof r.createdAt === 'string' &&
        Number.isFinite(Date.parse(r.createdAt)),
    )
    .map(r =>
      r.origin === 'memory'
        ? {
            key: String(r.key),
            id: 'manual-history:' + String(r.id),
            origin: 'memory',
            createdAt: String(r.createdAt),
          }
        : rememberRecentSummaryStamp(feed, r.removalVersion, {
            key: String(r.key),
            id: String(r.id),
            origin: r.origin as GeneratedReportRow['origin'],
            kind: r.kind as GeneratedReportRow['kind'],
            createdAt: String(r.createdAt),
            unavailable: r.unavailable === 1,
            ...(!feed && forRemoval && typeof r.removalVersion === 'string'
              ? { removalVersion: r.removalVersion }
              : {}),
          }),
    );
}
