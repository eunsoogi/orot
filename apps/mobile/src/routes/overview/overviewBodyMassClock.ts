import {
  localQueryTimestampKey,
  localQueryTimestampKeyExpression,
  type SqlExecutor,
} from '@orot/storage';
import { defaultQuantityObservationEvidence } from '../../healthEvidence/defaultObservationEvidence';
import { currentEvidenceCondition } from '../../healthEvidence/evidenceCandidateScope';
import { overviewBodyMassConcept } from '../../healthEvidence/healthContext/healthPatternPointFilter';

/** Only a positive, currently admitted future kg point can expire this facet. */
export async function captureBodyMassClock(
  tx: SqlExecutor,
  now: Date,
  midnight: Date,
) {
  const at = localQueryTimestampKeyExpression('r.effective_at');
  try {
    const { rows } = await tx.execute(
      `SELECT r.effective_at
       FROM health_observations r WHERE ${currentEvidenceCondition('health_observation')}
         AND ${overviewBodyMassConcept("lower(json_extract(r.payload_json, '$.concept'))")}
         AND json_extract(r.payload_json, '$.observationKind') = 'measurement'
         AND json_extract(r.payload_json, '$.value.kind') = 'quantity'
         AND json_extract(r.payload_json, '$.value.unit') = 'kg'
         AND json_type(r.payload_json, '$.value.amount') IN ('integer', 'real')
         ${defaultQuantityObservationEvidence()}
         AND ${at} >= ? AND ${at} < ? ORDER BY ${at} LIMIT 1`,
      [
        localQueryTimestampKey(now.toISOString()),
        localQueryTimestampKey(midnight.toISOString()),
      ],
    );
    const value = rows[0]?.effective_at;
    if (typeof value !== 'string') return;
    const boundary = Date.parse(value);
    if (Number.isFinite(boundary) && boundary >= now.getTime())
      return Math.max(boundary, now.getTime() + 1);
  } catch {
    // Unknown never becomes proof that a new point is due.
  }
}
