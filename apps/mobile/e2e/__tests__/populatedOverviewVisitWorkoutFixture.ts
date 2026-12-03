import type { RecordRepository } from '@orot/storage';
import { clarificationQuestions } from '../../src/agent/visitQuestions/clarificationQuestions';
import { localEvidenceFingerprint } from '../../src/agent/visitQuestions/evidence';
import { saveReviewedVisitQuestions } from '../../src/agent/visitQuestions/persistence';
import { appointment } from '../../src/agent/visitQuestions/testing/persistenceFixtures';
import {
  mapCommonObservationSample,
  toCommonObservationRecord,
} from '../../src/healthkit/commonObservations/mapper';
import { healthKitSample } from '../../src/healthkit/commonObservations/testSupport';

export const upgradeWorkoutId = 'C59FDB7C-7B52-4BE8-994B-D33C6FC6D396';

/** Real visit save and HealthKit observation encoding on the shared fixture DB. */
export async function seedPopulatedOverviewVisitWorkout(
  records: RecordRepository,
  now: Date,
) {
  const upcoming = {
    ...appointment,
    effectiveAt: '2035-01-03T12:00:00.000Z',
    calendarEventSnapshot: {
      ...appointment.calendarEventSnapshot!,
      occurrenceDate: '2035-01-03T12:00:00.000Z',
      timeZoneIdentifier: 'UTC',
    },
  };
  await records.put('appointment', upcoming);
  await saveReviewedVisitQuestions({
    appointmentId: upcoming.id,
    expectedAppointmentRevision: localEvidenceFingerprint(upcoming),
    questions: clarificationQuestions.slice(0, 1).map(question => ({
      ...question,
      identity: { id: 'synthetic-upgrade-visit-question' },
      kind: 'clarification',
      priority: 'routine',
      citations: [],
    })),
    expectedSavedQuestions: [],
    evidence: {
      batch: { items: [], coverage: [], conflicts: [] },
      metadataByCitation: new Map(),
      memoryStatus: 'not_searched',
    },
    repository: records,
    now: now.toISOString(),
    revalidateEvidence: async citations => citations.length === 0,
  });
  const startDate = new Date(now.getTime() - 3_600_000).toISOString();
  const endDate = new Date(now.getTime() - 1_800_000).toISOString();
  const mapped = mapCommonObservationSample(
    'workouts',
    healthKitSample('workouts', { id: upgradeWorkoutId, startDate, endDate }),
  );
  if (mapped.status !== 'mapped') throw new Error('Synthetic workout invalid.');
  const workout = toCommonObservationRecord(mapped.observation, endDate);
  await records.put('health_observation', workout);
  return workout.id;
}
