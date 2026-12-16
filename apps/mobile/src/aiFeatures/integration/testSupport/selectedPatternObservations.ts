import type { createRecordRepository } from '@orot/storage';
import { reportObservation } from './dailyReportFailureStageFixtures';

export const importedPatternProvenance = (sensor: string, id: string) => ({
  ...reportObservation.provenance,
  origin: 'imported' as const,
  source: {
    system: 'healthkit',
    sourceIdentifier: sensor,
    productType: 'test',
  },
  sourceRecordIds: [id],
});

export function patternStepWriter(
  repository: ReturnType<typeof createRecordRepository>,
  at: (day: number, time: string) => string,
) {
  return async (
    day: number,
    id: string,
    amount: number,
    from: string,
    to: string,
  ) => {
    const start = at(day, from);
    const end = at(day, to);
    await repository.put('health_observation', {
      ...reportObservation,
      id,
      concept: 'step_count',
      effectiveAt: start,
      recordedAt: start,
      endedAt: end,
      ingestedAt: end,
      value: { kind: 'quantity', amount, unit: 'count' },
      provenance: {
        ...reportObservation.provenance,
        origin: 'imported',
        source: {
          system: 'healthkit',
          sourceIdentifier: 'steps.sensor',
          productType: 'phone',
        },
        sourceRecordIds: [id],
      },
    });
  };
}
