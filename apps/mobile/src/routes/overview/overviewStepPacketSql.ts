import { localQueryTimestampKeyExpression } from '@orot/storage';
import { currentEvidenceCondition } from '../../healthEvidence/evidenceCandidateScope';

export const overviewStepPacketStart =
  localQueryTimestampKeyExpression('r.effective_at');
export const overviewStepPacketEndField =
  "json_extract(r.payload_json, '$.endedAt')";

/** Match the canonical main in-window Steps candidates and covering index. */
export const overviewStepPacketEvidence = `
  ${currentEvidenceCondition('health_observation')}
  AND lower(json_extract(r.payload_json, '$.concept')) = 'step_count'
  AND lower(json_extract(r.payload_json, '$.concept')) IN ('step_count', 'workout_duration')
  AND json_extract(r.payload_json, '$.observationKind') = 'measurement'
  AND json_extract(r.payload_json, '$.value.kind') = 'quantity'
  AND json_extract(r.payload_json, '$.value.unit') = 'count'`;
