import type { HealthObservation } from '@orot/domain';
import type { EvidenceSourceDocument } from '../evidenceRegistry';

export const syntheticMeasurementTime = '2035-02-13T03:00:00.000Z';
export const syntheticWorkoutDuration = 74.381246814512351;

export function syntheticHealthMeasurement(
  concept: string,
  amount: number,
  unit: string,
): EvidenceSourceDocument {
  const record: HealthObservation = {
    id: 'opaque-observation',
    concept,
    observationKind: 'measurement',
    value: { kind: 'quantity', amount, unit },
    effectiveAt: syntheticMeasurementTime,
    recordedAt: syntheticMeasurementTime,
    ingestedAt: syntheticMeasurementTime,
    provenance: { origin: 'imported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
  };
  return {
    sourceKind: 'personal_record',
    records: [{ kind: 'health_observation', record }],
  };
}
