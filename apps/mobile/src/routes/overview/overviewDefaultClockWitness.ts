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
import { healthObservationIntervals } from '../../healthEvidence/healthContext/healthContextCoveringIndexes';
import { overviewAsleepIntervalCondition } from './overviewAsleepInterval';
import { overviewQuantityConcept } from './overviewQuantityMetric';
import { overviewMetricWindow } from './overviewMetricWindow';

export type OverviewClockWitness = Readonly<{
  capturedAt: number;
  validBefore: number;
  fromInclusive: string;
  timeZone: string;
  heartValidBefore?: number | undefined;
  sleepValidBefore?: number | undefined;
  bodyMassValidBefore?: number | undefined;
  bloodPressureValidBefore?: number | undefined;
  workoutsValidBefore?: number | undefined;
  stepsValidBefore?: number | undefined;
}>;

const movingOverviewFacets = {
  // Every heart reading is drawn on the day it starts, so one that started
  // before the window cannot change the display when it ends. A sleep can.
  heart: {
    ongoingFromWindow: true,
    condition: "json_extract(r.payload_json, '$.concept') IN (?, ?, ?)",
    concepts: [
      overviewQuantityConcept.heartRate,
      overviewQuantityConcept.restingHeartRate,
      overviewQuantityConcept.walkingHeartRate,
    ],
  },
  sleep: {
    ongoingFromWindow: false,
    condition: overviewAsleepIntervalCondition,
    concepts: [],
  },
} as const;

/** Read separate time edges inside the same protected chart admission. An
 * unchanged Heart does not have to refresh just because a Sleep interval grew. */
async function captureOverviewMovingEdges(
  tx: SqlExecutor,
  now: Date,
  midnight: Date,
  selection: readonly string[],
  fromInclusive: string,
) {
  const facets = (['heart', 'sleep'] as const).filter(facet =>
    selection.includes(facet === 'heart' ? 'heartRate' : 'sleep'),
  );
  const edges: { heart?: number; sleep?: number } = {};
  if (!facets.length) return edges;
  const at = localQueryTimestampKeyExpression('r.effective_at');
  const end = localQueryTimestampKeyExpression(
    "json_extract(r.payload_json, '$.endedAt')",
  );
  const cutoff = localQueryTimestampKey(now.toISOString());
  const edge = localQueryTimestampKey(midnight.toISOString());
  const from = localQueryTimestampKey(fromInclusive);
  const current = currentEvidenceCondition('health_observation');
  const observations = await healthObservationIntervals(tx);
  const { rows } = await tx.execute(
    `SELECT ${facets
      .map(facet => {
        const { condition, ongoingFromWindow } = movingOverviewFacets[facet];
        return `(SELECT r.effective_at FROM ${observations}
        WHERE ${current} AND ${at} >= ? AND ${at} < ? AND (${condition})
        ORDER BY ${at} LIMIT 1) AS ${facet}_next,
        EXISTS(SELECT 1 FROM ${observations}
        WHERE ${ongoingFromWindow ? `${at} >= ? AND ` : ''}${at} < ? AND ${end} >= ?
          AND ${current} AND (${condition})) AS ${facet}_ongoing`;
      })
      .join(', ')}`,
    facets.flatMap(facet => {
      const { concepts, ongoingFromWindow } = movingOverviewFacets[facet];
      const lower = ongoingFromWindow ? [from] : [];
      return [
        ...[cutoff, edge, ...concepts],
        ...[...lower, cutoff, cutoff, ...concepts],
      ];
    }),
  );
  const row = rows[0];
  if (!row) return;
  for (const facet of facets) {
    const ongoing = row[`${facet}_ongoing`];
    const next = row[`${facet}_next`];
    if (
      (ongoing !== 0 && ongoing !== 1) ||
      (next !== null && typeof next !== 'string')
    )
      return;
    const boundary = next === null ? midnight.getTime() : Date.parse(next);
    if (!Number.isFinite(boundary) || boundary < now.getTime()) return;
    edges[facet] = ongoing
      ? now.getTime() + 1
      : Math.min(Math.max(boundary, now.getTime() + 1), midnight.getTime());
  }
  return edges;
}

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
  try {
    const edges = await captureOverviewMovingEdges(
      tx,
      now,
      midnight,
      selection,
      window.fromInclusive,
    );
    if (!edges) return;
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
      validBefore: Math.min(
        edges.heart ?? Infinity,
        edges.sleep ?? Infinity,
        midnight.getTime(),
      ),
      heartValidBefore: edges.heart,
      sleepValidBefore: edges.sleep,
      fromInclusive: window.fromInclusive,
      timeZone: window.timeZone,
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

/** A finite Sleep edge is not proof that a concurrently due Heart or a new
 * civil-day window is safe for a single-facet update. */
export function overviewSleepIsOnlyMovingEdgeDue(
  receipt: OverviewClockWitness,
  now: Date,
) {
  const at = now.getTime();
  return (
    receipt.sleepValidBefore !== undefined &&
    at >= receipt.sleepValidBefore &&
    at < (receipt.heartValidBefore ?? Infinity) &&
    overviewClockWindowCurrent(receipt, now)
  );
}

/** A scoped Sleep refresh cannot extend any other point or Heart receipt. */
export function advanceOverviewSleepClock(
  previous: OverviewClockWitness,
  sleep: OverviewClockWitness,
) {
  if (
    sleep.sleepValidBefore === undefined ||
    previous.fromInclusive !== sleep.fromInclusive ||
    previous.timeZone !== sleep.timeZone ||
    sleep.capturedAt < previous.capturedAt
  )
    return;
  return {
    ...previous,
    capturedAt: sleep.capturedAt,
    sleepValidBefore: sleep.sleepValidBefore,
    validBefore: Math.min(
      sleep.validBefore,
      previous.heartValidBefore ?? Infinity,
    ),
  };
}
