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

/** Read stored components on the caller's snapshot; no HealthKit query and no
 * network. Pairing happens before any aggregate so both daily means always
 * describe the same measurements (the generic quantity read cannot). */
export async function readOverviewBloodPressure(
  tx: SqlExecutor,
  report: OverviewChartHealthContext,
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
       ${field('provenance.source.sourceName')} AS name
     FROM health_observations r
     WHERE ${currentEvidenceCondition('health_observation')}
       AND ${field('concept')} IN ('blood pressure systolic',
         'blood pressure diastolic')
       AND ${field('observationKind')} = 'measurement'
       AND ${field('value.kind')} = 'quantity'
       AND json_type(r.payload_json, '$.value.amount') IN ('integer', 'real')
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
    return [
      {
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
      },
    ];
  });
  const { projection, unpaired } = projectOverviewBloodPressure(
    report,
    components,
  );
  if (unpaired) return { bloodPressureEmpty: 'unpaired' };
  return projection ? { bloodPressure: projection } : {};
}
