import { STORAGE_TABLES } from '@orot/storage';
import type { RecordKind, SqlExecutor } from '@orot/storage';
import { candidateScopeCondition } from '../evidenceCandidateScope';
import {
  dailyReportObservationFamily,
  dailyReportPrimarySourceKinds,
} from './dailyReportPrimarySources';

const sources: readonly (readonly [RecordKind, string?])[] = [
  ...dailyReportPrimarySourceKinds.map(
    kind =>
      [
        kind,
        kind === 'health_observation'
          ? dailyReportObservationFamily
          : undefined,
      ] as const,
  ),
  [
    'source_record',
    "json_extract(r.payload_json, '$.sourceKind') = 'medical_document'",
  ],
  ['transcript_segment'],
];

/** Whether the app holds a record of a kind the Daily Report reads, on any
 * day. Each kind stops at its first row, and no payload leaves SQLite. An
 * imported document counts even when its text could not be extracted: the app
 * does hold it. */
export async function hasDailyReportRecordOfAnyDay(
  tx: SqlExecutor,
  current: () => boolean,
): Promise<boolean | undefined> {
  for (const [kind, only] of sources) {
    const scope = candidateScopeCondition(kind);
    const { rows } = await tx.execute(
      `SELECT 1 FROM ${STORAGE_TABLES[kind].table} r
        WHERE ${scope.sql}${only ? ` AND ${only}` : ''} LIMIT 1`,
      scope.parameters,
    );
    if (!current()) return undefined;
    if (rows.length) return true;
  }
  return false;
}
