import type {
  DailyReportSourceCoverage,
  DailyReportSourceRecord,
} from '@orot/domain';
import type { LocalHealthEvidenceRecord } from '../localEvidenceQueries';
import type { DailyReportLineage } from '../../storage/dailyReportStorageTypes';

/** Historical values are kept separate so they cannot be presented as today's observations. */
export interface DailyReportSnapshotResult {
  behaviorValues?: LocalHealthEvidenceRecord[];
  baselineValues?: LocalHealthEvidenceRecord[];
  /** Ephemeral metadata-only proof, tied to the same protected snapshot. */
  recipientProvenance?: {
    readonly opaqueParentIds: readonly string[];
    readonly audioParentIds: readonly string[];
  };
  values: LocalHealthEvidenceRecord[];
  lineage: DailyReportLineage[];
  sourceSnapshot: {
    revision: string;
    mutationGeneration: number;
    deletionGeneration: number;
    records: DailyReportSourceRecord[];
    coverage: DailyReportSourceCoverage[];
  };
}

/** Pair current facts with their same-position receipts. Historical receipts
 * follow that prefix and remain attached to the snapshot for report lineage. */
export function dailyReportPrimarySourceRecords(
  snapshot: DailyReportSnapshotResult,
) {
  return snapshot.sourceSnapshot.records.slice(0, snapshot.values.length);
}
