import { captureOverviewStepsClock } from './overviewStepsClock';
import { captureOverviewWorkoutClock } from './overviewWorkoutClock';
import { captureBodyMassClock } from './overviewBodyMassClock';
import { captureOverviewBloodPressureClock } from './readOverviewBloodPressure';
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
  sleepOnly?: true;
  bodyMassValidBefore?: number | undefined;
  bloodPressureValidBefore?: number | undefined;
  workoutsValidBefore?: number | undefined;
  stepsValidBefore?: number | undefined;
}>;

/** Positive time trigger for selected local Heart and, if selected, Sleep.
 * Run only inside the admitting chart transaction. This proves a reason to
 * refresh these projections, not that any other selected panel is current.
 * It conveys neither source revision nor permission. */
export async function captureDefaultOverviewClock(
  tx: SqlExecutor,
  now: Date,
  selection: readonly string[],
): Promise<OverviewClockWitness | undefined> {
  const sleep = selection.includes('sleep');
  const heartSelected = selection.includes('heartRate');
  const bodyMass = selection.includes('bodyMass');
  const pressure = selection.includes('bloodPressure');
  const workouts = selection.includes('workouts');
  const steps = selection.includes('steps');
  if (
    (!heartSelected &&
      !sleep &&
      !bodyMass &&
      !pressure &&
      !workouts &&
      !steps) ||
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
  const cohort =
    [heartSelected ? heart : '', sleep ? overviewAsleepIntervalCondition : '']
      .filter(Boolean)
      .map(predicate => `(${predicate})`)
      .join(' OR ') || '0';
  const concepts = heartSelected ? heartCategories : [];
  const cutoff = localQueryTimestampKey(window.toExclusive);
  const edge = localQueryTimestampKey(midnight.toISOString());
  const current = currentEvidenceCondition('health_observation');
  try {
    const { rows } = await tx.execute(
      `SELECT
         (SELECT r.effective_at FROM health_observations r
          WHERE ${current} AND ${at} >= ? AND ${at} < ?
            AND (${cohort})
          ORDER BY ${at} LIMIT 1) AS next_point,
         EXISTS(SELECT 1 FROM health_observations r
          WHERE ${current}
            AND (${cohort})
            AND ${at} < ? AND ${end} >= ?) AS ongoing_interval`,
      [cutoff, edge, ...concepts, ...concepts, cutoff, cutoff],
    );
    const row = rows[0];
    if (!row || (row.ongoing_interval !== 0 && row.ongoing_interval !== 1))
      return;
    const next = row.next_point;
    if (next !== null && typeof next !== 'string') return;
    const boundary = next === null ? midnight.getTime() : Date.parse(next);
    if (!Number.isFinite(boundary) || boundary < now.getTime()) return;
    const bodyMassValidBefore = bodyMass
      ? await captureBodyMassClock(tx, now, midnight)
      : undefined;
    const bloodPressureValidBefore = pressure
      ? await captureOverviewBloodPressureClock(tx, now, midnight).catch(
          () => undefined,
        )
      : undefined;
    const workoutsValidBefore = workouts
      ? await captureOverviewWorkoutClock(tx, now, midnight).catch(
          () => undefined,
        )
      : undefined;
    const stepsValidBefore = steps
      ? await captureOverviewStepsClock(tx, now, window.timeZone).catch(
          () => undefined,
        )
      : undefined;
    return {
      stepsValidBefore,
      workoutsValidBefore,
      bloodPressureValidBefore,
      capturedAt: now.getTime(),
      validBefore: row.ongoing_interval
        ? now.getTime() + 1
        : Math.min(Math.max(boundary, now.getTime() + 1), midnight.getTime()),
      fromInclusive: window.fromInclusive,
      timeZone: window.timeZone,
      ...(sleep && !heartSelected ? { sleepOnly: true as const } : {}),
      ...(bodyMassValidBefore === undefined ? {} : { bodyMassValidBefore }),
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
  return overviewClockWindowCurrent(receipt, now);
}

export function overviewClockWindowCurrent(
  receipt: OverviewClockWitness,
  now: Date,
) {
  const time = now.getTime();
  if (!Number.isFinite(time) || time < receipt.capturedAt) return false;
  const window = overviewMetricWindow(now);
  return (
    window.fromInclusive === receipt.fromInclusive &&
    window.timeZone === receipt.timeZone
  );
}
