import { bindOverviewComparisonSource } from './overviewComparisonSource';
import {
  overviewObservationMember,
  overviewObservationMemberSql,
  setObservationMembers,
} from '../../healthEvidence/overviewObservationMembers';
import {
  localQueryTimestampKey,
  localQueryTimestampKeyExpression,
  type SqlExecutor,
} from '@orot/storage';
import { currentEvidenceCondition } from '../../healthEvidence/evidenceCandidateScope';
import { quantitySensorSourceSql } from '../../healthEvidence/healthContext/quantitySensorSourceSql';
import type { OverviewChartHealthContext } from '../../healthEvidence/healthContext/healthContextReport';
import { bloodPressureComponent } from '../../healthkit/bloodPressure/readingPairs';
import {
  projectOverviewBloodPressure,
  type OverviewBloodPressureComponent,
} from './overviewBloodPressure';
import type { OverviewMetricProjection } from './metricProjection';

/** Bound one Home read; a real 15-day history is far below this. */
export const overviewBloodPressureRowLimit = 5000;

const field = (path: string) => `json_extract(r.payload_json, '$.${path}')`;
const overviewBloodPressureRow = `${currentEvidenceCondition('health_observation')}
       AND ${field('concept')} IN ('blood pressure systolic',
         'blood pressure diastolic')
       AND ${field('observationKind')} = 'measurement'
       AND ${field('value.kind')} = 'quantity'
       AND json_type(r.payload_json, '$.value.amount') IN ('integer', 'real')`;

/** Read stored components on the caller's snapshot; no HealthKit query and no
 * network. Pairing happens before any aggregate so both daily means always
 * describe the same measurements (the generic quantity read cannot). */
export async function readOverviewBloodPressure(
  tx: SqlExecutor,
  report: Pick<OverviewChartHealthContext, 'window' | 'days' | 'limitations'>,
  window: { readonly fromInclusive: string; readonly toExclusive: string },
): Promise<{
  bloodPressure?: OverviewMetricProjection;
  bloodPressureEmpty?: 'unpaired' | 'truncated';
}> {
  const at = localQueryTimestampKeyExpression('r.effective_at');
  const { rows } = await tx.execute(
    `SELECT r.id AS id, ${field('effectiveAt')} AS effective_at,
       ${field('concept')} AS concept, ${field('value.amount')} AS amount,
       ${field('value.unit')} AS unit,
       ${field('provenance.sourceRecordIds')} AS source_record_ids,
       ${quantitySensorSourceSql} AS sensor,
       ${field('provenance.source.sourceIdentifier')} AS identifier,
       ${field('provenance.source.sourceName')} AS name,
       ${overviewObservationMemberSql} AS source_member
     FROM health_observations r
     WHERE ${overviewBloodPressureRow}
       AND ${at} >= ? AND ${at} < ?
     ORDER BY ${at} DESC, r.id
     LIMIT ?`,
    [
      localQueryTimestampKey(window.fromInclusive),
      localQueryTimestampKey(window.toExclusive),
      overviewBloodPressureRowLimit + 1,
    ],
  );
  if (rows.length > overviewBloodPressureRowLimit)
    return { bloodPressureEmpty: 'truncated' };
  const components = rows.flatMap((row): OverviewBloodPressureComponent[] => {
    let sourceRecordIds: unknown;
    try {
      sourceRecordIds = JSON.parse(String(row.source_record_ids ?? '[]'));
    } catch {
      sourceRecordIds = [];
    }
    if (
      typeof row.id !== 'string' ||
      typeof row.effective_at !== 'string' ||
      typeof row.concept !== 'string' ||
      // The SQL list and this shared rule must agree with Records' category.
      !bloodPressureComponent(row.concept) ||
      typeof row.amount !== 'number' ||
      typeof row.unit !== 'string'
    )
      return [];
    const component: OverviewBloodPressureComponent = {
      id: row.id,
      effectiveAt: row.effective_at,
      concept: row.concept,
      amount: row.amount,
      unit: row.unit,
      provenance: {
        sourceRecordIds: Array.isArray(sourceRecordIds)
          ? sourceRecordIds.filter(item => typeof item === 'string')
          : [],
      },
      sensor: typeof row.sensor === 'string' ? row.sensor : '',
      identifier:
        typeof row.identifier === 'string' && row.identifier
          ? row.identifier
          : null,
      name: typeof row.name === 'string' ? row.name : null,
    };
    const member = overviewObservationMember(row.source_member);
    return [member ? setObservationMembers(component, [member]) : component];
  });
  const { projection, unpaired } = projectOverviewBloodPressure(
    report,
    components,
  );
  if (unpaired) return { bloodPressureEmpty: 'unpaired' };
  return projection
    ? { bloodPressure: bindOverviewComparisonSource(tx, projection) }
    : {};
}

/** A future component, including one-sided or mixed-unit input, can change the
 * exact paired chart or its absence/evidence state without any new write. */
export async function captureOverviewBloodPressureClock(
  tx: SqlExecutor,
  now: Date,
  midnight: Date,
): Promise<number | undefined> {
  const at = localQueryTimestampKeyExpression('r.effective_at');
  const { rows } = await tx.execute(
    `SELECT r.effective_at FROM health_observations r
     WHERE ${overviewBloodPressureRow} AND ${at} >= ? AND ${at} < ?
     ORDER BY ${at} LIMIT 1`,
    [
      localQueryTimestampKey(now.toISOString()),
      localQueryTimestampKey(midnight.toISOString()),
    ],
  );
  const value = rows[0]?.effective_at;
  if (typeof value !== 'string') return;
  const instant = Date.parse(value);
  // The canonical BP read is half-open at 'now'; equality is still excluded.
  if (Number.isFinite(instant) && instant >= now.getTime()) return instant + 1;
}
