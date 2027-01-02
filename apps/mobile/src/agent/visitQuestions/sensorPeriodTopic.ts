import type { HealthObservation } from '@orot/domain';
import { isBulkSensorObservation } from '../../aiFeatures/integration/providerObservationProjection';
import type { HealthContextTopic } from '../../healthEvidence/healthContext/types';

/** The period topic that stands for one row of a bulk sensor series. */
export function sensorPeriodTopic(
  record: HealthObservation,
): HealthContextTopic | undefined {
  if (!isBulkSensorObservation({ kind: 'health_observation', record })) return;
  const concept = record.concept.toLowerCase();
  if (['step_count', 'workout_duration'].includes(concept)) return 'activity';
  if (['sleep', 'hkcategorytypeidentifiersleepanalysis'].includes(concept))
    return 'sleep';
  // The quantity reader covers arbitrary typed measurement concepts, not only UI-known vital signs.
  return 'measurements';
}
