import {
  localQueryTimestampKeyExpression,
  type AppleDerivedHeartRateCategory,
} from '@orot/storage';
import { currentEvidenceCondition } from './evidenceCandidateScope';

export type TypedHeartRateCategory =
  'ordinary_average' | AppleDerivedHeartRateCategory;

/** Canonical SQL membership shared by the explicit typed heart reader and native scoped mutation predicates. No report execution or storage orchestration belongs here. */
export function typedHeartRateSelection(
  category: TypedHeartRateCategory,
  from: string,
  to: string,
) {
  const at = localQueryTimestampKeyExpression('r.effective_at');
  // Exactly the same candidate membership is used for bounds and the complete read.
  const condition = `json_extract(r.payload_json, '$.concept') = ?
        AND json_extract(r.payload_json, '$.observationKind') = 'measurement'
        AND json_extract(r.payload_json, '$.value.kind') = 'quantity'
        AND json_extract(r.payload_json, '$.value.unit') = 'count/min'
        AND ${currentEvidenceCondition('health_observation')}
        AND (${at}) >= ? AND (${at}) < ?`;
  const concept = category === 'ordinary_average' ? 'heart_rate' : category;
  return { condition, at, parameters: [concept, from, to] };
}
