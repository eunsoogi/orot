import { HealthObservationSchema } from '@orot/domain';
import {
  localQueryTimestampKey,
  localQueryTimestampKeyExpression,
  type SqlExecutor,
} from '@orot/storage';
import { currentEvidenceCondition } from '../../healthEvidence/evidenceCandidateScope';
import { readOverviewChartHealthContext } from '../../healthEvidence/healthContext/healthContextReport';
import { bloodPressureComponent } from '../../healthkit/bloodPressure/readingPairs';
import {
  bloodPressureChange,
  type OverviewBloodPressurePeriod,
} from './overviewBloodPressureComparison';
import { overviewComparisonFactMetrics } from './overviewComparisonMetrics';
import { overviewMetricWindow } from './overviewMetricWindow';
import { readOverviewBloodPressure } from './readOverviewBloodPressure';
import { readOverviewPreferenceProof } from './selectedOverviewSnapshot';

/** The fact retains at most this many components; a larger window refuses. */
const dependentLimit = 4096;

/** Every exact-concept component in the two compared weeks, including the
 * ones left out of the values: any change to them retires the fact. */
async function readBloodPressureDependents(
  tx: SqlExecutor,
  from: string,
  to: string,
) {
  const at = localQueryTimestampKeyExpression('r.effective_at');
  const field = (path: string) => `json_extract(r.payload_json, '$.${path}')`;
  const { rows } = await tx.execute(
    `SELECT r.id, r.payload_json FROM health_observations r
      WHERE ${at} >= ? AND ${at} < ?
        AND ${field('concept')} IN ('blood pressure systolic',
          'blood pressure diastolic')
        AND ${field('observationKind')} = 'measurement'
        AND ${field('value.kind')} = 'quantity'
        AND json_type(r.payload_json, '$.value.amount') IN ('integer', 'real')
        AND ${currentEvidenceCondition('health_observation')}
      ORDER BY r.id ASC LIMIT ?`,
    [
      localQueryTimestampKey(from),
      localQueryTimestampKey(to),
      dependentLimit + 1,
    ],
  );
  if (rows.length > dependentLimit) return;
  return rows.map(row => {
    if (typeof row.payload_json !== 'string')
      throw new Error('Overview source row malformed.');
    const record = HealthObservationSchema.parse(JSON.parse(row.payload_json));
    if (record.id !== row.id || !bloodPressureComponent(record.concept))
      throw new Error('Overview source identity disagrees.');
    return { kind: 'health_observation' as const, record };
  });
}

/** The bounded Recent Changes fact for blood pressure. It exists only when the
 * screen compares (§6.1), and its numbers are the screen's: the same read,
 * Math.round means and the rounded actual difference per component. No
 * combined direction, stage, judgement or reference value. */
export async function readSelectedOverviewBloodPressureChange(
  tx: SqlExecutor,
  now: Date,
  signal: AbortSignal,
) {
  if (signal.aborted) return;
  const { selection, witness } = await readOverviewPreferenceProof(tx);
  if (!selection.includes('bloodPressure') || !witness || signal.aborted)
    return;
  const window = overviewMetricWindow(now);
  const period = await readOverviewChartHealthContext(tx, window);
  if (signal.aborted) return;
  const { bloodPressure: metric } = await readOverviewBloodPressure(
    tx,
    period,
    window,
  );
  const comparison = metric?.bloodPressure?.comparison;
  if (!metric || !comparison || !metric.comparison || signal.aborted) return;
  const days = period.days.filter(day => !day.partial).slice(-14);
  if (days.length !== 14) return;
  const observations = await readBloodPressureDependents(
    tx,
    days[0]!.fromInclusive,
    days.at(-1)!.toExclusive,
  );
  if (!observations?.length || signal.aborted) return;
  const change = bloodPressureChange(comparison);
  const side = (item: OverviewBloodPressurePeriod) => ({
    from: item.dates[0]!,
    through: item.dates[6]!,
    recordedDays: item.recordedDays,
    totalDays: 7 as const,
    systolic: Math.round(item.systolic),
    diastolic: Math.round(item.diastolic),
  });
  const movement = (delta: number) => ({
    direction:
      delta === 0
        ? ('similar' as const)
        : delta > 0
          ? ('up' as const)
          : ('down' as const),
    magnitude: Math.abs(delta),
  });
  const previous = side(comparison.previous);
  const recent = side(comparison.recent);
  if (
    ![previous, recent].every(item =>
      [item.systolic, item.diastolic].every(Number.isSafeInteger),
    ) ||
    ![change.systolic, change.diastolic].every(Number.isSafeInteger)
  )
    return;
  const fact = Object.freeze({
    metric: overviewComparisonFactMetrics.bloodPressure,
    statistic: 'paired_single_device_recorded_day_mean' as const,
    unit: 'mmHg' as const,
    previous,
    recent,
    systolic: movement(change.systolic),
    diastolic: movement(change.diastolic),
  });
  return {
    fact,
    source: {
      metric,
      period,
      pairedComponents: true as const,
      observations,
      selectionWitness: witness,
    },
  };
}
