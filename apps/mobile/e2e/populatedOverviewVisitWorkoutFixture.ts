import type { RecordRepository } from '@orot/storage';
import { clarificationQuestions } from '../src/agent/visitQuestions/clarificationQuestions';
import { visitAppointmentRevision } from '../src/agent/visitQuestions/visitAppointmentRevision';
import { saveReviewedVisitQuestions } from '../src/agent/visitQuestions/persistence';
import { appointment } from '../src/agent/visitQuestions/testSupport/persistenceFixtures';
import {
  mapCommonObservationSample,
  toCommonObservationRecord,
} from '../src/healthkit/commonObservations/mapper';
import { healthKitSample } from '../src/healthkit/commonObservations/testSupport';

export const upgradeWorkoutId = 'C59FDB7C-7B52-4BE8-994B-D33C6FC6D396';

/** Real visit save and HealthKit observation encoding on the shared fixture DB. */
export async function seedPopulatedOverviewVisitWorkout(
  records: RecordRepository,
  now: Date,
  workout?: {
    id: string;
    startDate: string;
    endDate: string;
    sourceIdentifier: string;
  },
) {
  const appointmentDate = new Date(
    now.getTime() + 2 * 86_400_000,
  ).toISOString();
  const upcoming = {
    ...appointment,
    effectiveAt: appointmentDate,
    calendarEventSnapshot: {
      ...appointment.calendarEventSnapshot!,
      occurrenceDate: appointmentDate,
      timeZoneIdentifier: 'UTC',
    },
  };
  await records.put('appointment', upcoming);
  await saveReviewedVisitQuestions({
    appointmentId: upcoming.id,
    expectedAppointmentRevision: visitAppointmentRevision(upcoming),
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
    healthKitSample(
      'workouts',
      workout ?? { id: upgradeWorkoutId, startDate, endDate },
    ),
  );
  if (mapped.status !== 'mapped') throw new Error('Synthetic workout invalid.');
  const record = toCommonObservationRecord(
    mapped.observation,
    now.toISOString(),
  );
  await records.put('health_observation', record);
  return record.id;
}
