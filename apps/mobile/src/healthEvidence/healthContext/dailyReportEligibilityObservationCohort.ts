import {
  localQueryTimestampKey,
  localQueryTimestampKeyExpression,
} from '@orot/storage';
import type { SqlExecutor } from '@orot/storage';
import {
  healthObservationTimeIndex,
  healthObservationIntervalCoveringIndex,
} from './healthContextCoveringIndexes';
import type { DailyReportCalendarWindow } from './dailyReportWindow';

const pointIndex = healthObservationTimeIndex;
const intervalIndex = healthObservationIntervalCoveringIndex;
function hasCanonicalIndex(
  rows: Array<Record<string, unknown>>,
  expected: typeof pointIndex,
) {
  return rows.some(
    row =>
      row.name === expected.name &&
      row.sql === `CREATE INDEX ${expected.definition}`,
  );
}
const start = localQueryTimestampKeyExpression('effective_at');
const end = localQueryTimestampKeyExpression(
  "json_extract(payload_json, '$.endedAt')",
);

/** An exact candidate superset is enough here: the common record SELECT still
 * applies its entire original predicate and validates every resulting payload.
 * The disjoint branches avoid materializing old point payloads to check whether
 * they have an end. Canonical generation already installs these scalar indexes;
 * a legacy/future schema without both keeps the original query. */
export async function dailyReportEligibilityObservationCohort(
  tx: SqlExecutor,
  calendar: DailyReportCalendarWindow,
) {
  try {
    const { rows } = await tx.execute(
      "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'health_observations' AND name IN (?, ?)",
      [pointIndex.name, intervalIndex.name],
    );
    if (
      !hasCanonicalIndex(rows, pointIndex) ||
      !hasCanonicalIndex(rows, intervalIndex)
    )
      return;
  } catch {
    // An unavailable catalog does not certify the optional index shape.
    return;
  }
  const from = localQueryTimestampKey(calendar.interval.fromInclusive);
  const upper = localQueryTimestampKey(calendar.effectiveCutoff);
  return {
    from: `(SELECT id FROM health_observations INDEXED BY ${pointIndex.name}
      WHERE ${start} >= ? AND ${start} < ?
      UNION ALL SELECT id FROM health_observations INDEXED BY ${intervalIndex.name}
      WHERE ${end} > ? AND ${start} < ?)
      AS eligible_cohort CROSS JOIN health_observations r ON r.id = eligible_cohort.id`,
    parameters: [from, upper, from, from],
  };
}
