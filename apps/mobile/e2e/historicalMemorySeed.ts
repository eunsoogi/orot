import { createAgentMemory } from '@orot/agent-memory';
import type { Appointment, HealthObservation } from '@orot/domain';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { visitAppointmentRevision } from '../src/agent/visitQuestions/visitAppointmentRevision';
import { prepareVisitQuestionContext } from '../src/agent/visitQuestions/evidenceService';
import { saveReviewedVisitQuestions } from '../src/agent/visitQuestions/persistence';
import { LocalEvidenceReferenceRegistry } from '../src/aiFeatures/integration/evidenceRegistry';
import { registerHealthContextEvidence } from '../src/aiFeatures/integration/healthContextEvidence';
import { createHealthContextReader } from '../src/healthEvidence/healthContext/reader';
import { SqlCipherAgentMemoryStorage } from '../src/storage/agentMemoryStorage';

const now = '2026-10-07T04:00:00.000Z';
const date = '2026-11-01T09:00:00+09:00';
const questionText = '합성 기록을 다음 진료에서 어떻게 확인할까요?';
const appointment: Appointment = {
  id: 'native-historical-memory-appointment',
  effectiveAt: date,
  recordedAt: now,
  ingestedAt: now,
  provenance: { origin: 'user_reported', sourceRecordIds: [] },
  reviewState: { status: 'unreviewed' },
  status: 'scheduled',
  calendarEventIdentifier: 'native-historical-memory-calendar',
  calendarEventSnapshot: {
    title: 'Synthetic historical visit',
    timeZoneIdentifier: 'Asia/Seoul',
    isAllDay: false,
    occurrenceDate: '2026-11-01T00:00:00Z',
    isDetached: false,
    recurrenceRules: [],
  },
};
const observation: HealthObservation = {
  id: 'native-historical-memory-observation',
  effectiveAt: '2026-10-01T01:00:00Z',
  recordedAt: '2026-10-01T01:00:00Z',
  ingestedAt: '2026-10-02T00:00:00Z',
  provenance: {
    origin: 'imported',
    source: { system: 'healthkit', sourceIdentifier: 'com.example.synthetic' },
    sourceRecordIds: ['native-historical-memory-healthkit'],
  },
  reviewState: { status: 'unreviewed' },
  observationKind: 'measurement',
  concept: 'heart_rate',
  value: { kind: 'quantity', amount: 72, unit: 'count/min' },
};
const scope = {
  kind: 'health_context_period',
  version: 1,
  topic: 'measurements',
  window: {
    fromInclusive: '2026-10-01T00:00:00Z',
    toExclusive: '2026-10-05T00:00:00Z',
    timeZone: 'UTC',
  },
} as const;

/** Seed an approved original through the reviewed write, then reproduce the
 * legacy SQLite shape only for that exact synthetic row. */
export async function seedHistoricalMemory(database: SqlDatabase) {
  const records = createRecordRepository(database);
  const questionId = 'native-historical-memory-question';
  if (await records.get('visit_question', questionId))
    throw new Error('Historical fixture requires an isolated fresh seed.');
  await records.put('appointment', appointment);
  await records.put('health_observation', observation);
  const read = createHealthContextReader(database);
  const registry = new LocalEvidenceReferenceRegistry();
  const alias = registerHealthContextEvidence({
    registry,
    read,
    report: await read(scope.window, [scope.topic]),
    scope,
  });
  const reference = registry.resolve(alias);
  if (!reference)
    throw new Error('Synthetic historical source is unavailable.');
  const context = await prepareVisitQuestionContext({
    now,
    maxEvidenceItems: 9,
    repository: records,
    queryService: {
      queryNextConfirmedCalendarAppointment: async () => ({
        status: 'available',
        appointment,
      }),
      searchMemory: async () => ({ status: 'available', hits: [], limit: 3 }),
    },
    rag: { index: async () => undefined, search: async () => [] },
    buildChunks: async () => [],
    readHealthContext: read,
    currentTime: () => now,
  });
  if (context.status !== 'ready')
    throw new Error('Synthetic historical appointment is unavailable.');
  const citation = await context.reloadPersonalEvidence(reference);
  if (!citation)
    throw new Error('Synthetic historical evidence is unavailable.');
  const storage = new SqlCipherAgentMemoryStorage(database);
  const memory = await createAgentMemory({
    storage,
    embedder: {
      embed: async texts => texts.map(() => Float32Array.of(1, 0, 0)),
    },
  });
  try {
    const saved = await saveReviewedVisitQuestions({
      appointmentId: appointment.id,
      expectedAppointmentRevision: visitAppointmentRevision(appointment),
      expectedSavedQuestions: [],
      now,
      repository: records,
      questions: [
        {
          identity: { id: questionId },
          questionText,
          rationale: '합성 기간 기록을 함께 검토하는 질문입니다.',
          priority: 'routine',
          citations: [citation],
        },
      ],
      evidence: context.evidence,
      revalidateEvidence: context.revalidateEvidence,
      memory,
    });
    const originals = (await storage.listRecords()).filter(
      row => row.meta.memoryKey === `visit-question-review:${appointment.id}`,
    );
    const original = originals[0];
    if (saved.memoryStatus !== 'saved' || originals.length !== 1 || !original)
      throw new Error('Synthetic approved original did not commit.');
    await records.put('health_observation', {
      ...observation,
      id: 'native-historical-memory-new-observation',
      effectiveAt: '2026-10-01T02:00:00Z',
    });
    await database.execute(
      'DELETE FROM memory_period_attestation WHERE memory_id = ?',
      [original.id],
    );
    return { id: original.id, text: original.text };
  } finally {
    await memory.close();
  }
}
