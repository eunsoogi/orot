import type { SqlResult } from '@orot/storage';
import type { RecentMaterialRow } from './catalog';
import type { GeneratedReportRow } from './types';
import { rememberRecentSummaryStamp } from './catalogRowOwner';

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
