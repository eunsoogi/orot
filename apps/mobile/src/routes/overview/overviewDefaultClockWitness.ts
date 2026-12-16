import {
  localQueryTimestampKey,
  localQueryTimestampKeyExpression,
  type SqlExecutor,
} from '@orot/storage';
import { currentEvidenceCondition } from '../../healthEvidence/evidenceCandidateScope';
import { overviewAsleepIntervalCondition } from './overviewAsleepInterval';
import { overviewQuantityConcept } from './overviewQuantityMetric';
import { overviewMetricWindow } from './overviewMetricWindow';

export type OverviewClockWitness = Readonly<{
  capturedAt: number;
  validBefore: number;
  fromInclusive: string;
  timeZone: string;
}>;

/** Conservative time-only bound for the default local Heart/Sleep chart.
 * It conveys neither source revision nor permission. Run only in the same
 * already admitted transaction as the exact projection; other cohorts need
 * their own bounds, including deferred Steps and independent native workouts. */
export async function captureDefaultOverviewClock(
  tx: SqlExecutor,
  now: Date,
  selection: readonly string[],
): Promise<OverviewClockWitness | undefined> {
  if (
    selection.length !== 2 ||
    !selection.includes('heartRate') ||
    !selection.includes('sleep') ||
    !Number.isFinite(now.getTime())
  )
    return;
  const window = overviewMetricWindow(now);
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  const at = localQueryTimestampKeyExpression('r.effective_at');
  const end = localQueryTimestampKeyExpression(
    "json_extract(r.payload_json, '$.endedAt')",
  );
  const heart = "json_extract(r.payload_json, '$.concept') IN (?, ?, ?)";
  const heartCategories = [
    overviewQuantityConcept.heartRate,
    overviewQuantityConcept.restingHeartRate,
    overviewQuantityConcept.walkingHeartRate,
  ];
  const cutoff = localQueryTimestampKey(window.toExclusive);
  const edge = localQueryTimestampKey(midnight.toISOString());
  const current = currentEvidenceCondition('health_observation');
  try {
    const { rows } = await tx.execute(
      `SELECT
         (SELECT r.effective_at FROM health_observations r
          WHERE ${current} AND ${at} >= ? AND ${at} < ?
            AND (${heart} OR (${overviewAsleepIntervalCondition}))
          ORDER BY ${at} LIMIT 1) AS next_point,
         EXISTS(SELECT 1 FROM health_observations r
          WHERE ${current}
            AND (${heart} OR (${overviewAsleepIntervalCondition}))
            AND ${at} < ? AND ${end} >= ?) AS ongoing_interval`,
      [cutoff, edge, ...heartCategories, ...heartCategories, cutoff, cutoff],
    );
    const row = rows[0];
    if (!row || (row.ongoing_interval !== 0 && row.ongoing_interval !== 1))
      return;
    const next = row.next_point;
    if (next !== null && typeof next !== 'string') return;
    const boundary = next === null ? midnight.getTime() : Date.parse(next);
    if (!Number.isFinite(boundary) || boundary < now.getTime()) return;
    return {
      capturedAt: now.getTime(),
      validBefore: row.ongoing_interval
        ? now.getTime() + 1
        : Math.min(Math.max(boundary, now.getTime() + 1), midnight.getTime()),
      fromInclusive: window.fromInclusive,
      timeZone: window.timeZone,
    };
  } catch {
    return;
  }
}

export function overviewClockCurrent(receipt: OverviewClockWitness, now: Date) {
  const time = now.getTime();
  if (
    !Number.isFinite(time) ||
    time < receipt.capturedAt ||
    time >= receipt.validBefore
  )
    return false;
  const window = overviewMetricWindow(now);
  return (
    window.fromInclusive === receipt.fromInclusive &&
    window.timeZone === receipt.timeZone
  );
}
