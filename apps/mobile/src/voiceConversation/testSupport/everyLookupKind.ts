import {
  createRecordRepository,
  createVisitQuestionRecordRepository,
  readVisitQuestionRevision,
  type RecordKind,
  type SqlDatabase,
} from '@orot/storage';
import {
  appointment,
  audioSource,
  healthObservation,
  importedDoseEvent,
  medicationDefinition,
  transcriptSegment,
} from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { savedMemoryWords } from '../../memory/testSupport/savedMemoryWords';
import { createResearchArtifactStorage } from '../../storage/researchArtifactStorage';

const at = '2026-10-01T00:00:00.000Z';
export const recordingTitle = 'Markerrecording';

/** Words that occur in one stored record of each kind only, so that a lookup
 * result can be traced to it. */
export const recordMarkers: Record<RecordKind, readonly string[]> = {
  health_observation: ['synthetic_glucose'],
  symptom_entry: ['Markersymptom'],
  medication_definition: ['Markermedicine'],
  medication_assertion: ['Assertedmedicine'],
  dose_event: ['administrationmarker'],
  evidence_span: ['Markerdocument', '검사 메모 Aa'],
  source_record: ['Markerfile.pdf'],
  transcript_segment: ['Markertranscript'],
  visit_question: [savedMemoryWords.reviewedQuestions],
  appointment: [
    'Markerclinic',
    'Markernote',
    'Markerreason',
    'Markercalendartitle',
  ],
  encounter: ['Markerencounter'],
  visit_brief: ['Markerbrief'],
  visit_question_record: ['Markeranswer'],
};
export const researchMarker = 'Markerpublication';

const [clinic, note, reason, calendarTitle] = recordMarkers.appointment;
const only = (kind: RecordKind) => recordMarkers[kind][0]!;
const meta = (id: string, sources: string[] = []) => ({
  id,
  effectiveAt: at,
  recordedAt: at,
  ingestedAt: at,
  provenance: {
    origin: sources.length ? ('derived' as const) : ('user_reported' as const),
    sourceRecordIds: sources,
  },
  reviewState: { status: 'unreviewed' as const },
});
const imported = (id: string, sources: string[] = []) => ({
  ...meta(id),
  provenance: { origin: 'imported' as const, sourceRecordIds: sources },
});

/** Stores one record of every kind with the app's own writers, beside the
 * memories of `everySavedMemoryKind`, whose reviewed question it answers. */
export async function putEveryRecordKind(database: SqlDatabase) {
  const records = createRecordRepository(database);
  const visit = appointment(
    'visit-9',
    '2026-11-05T00:00:00.000Z',
    'scheduled',
    true,
  );
  // The seeded report writes this question directly. The app saves a question
  // only together with a stored appointment, so give it one.
  await records.put('appointment', { ...visit, id: 'synthetic-appointment' });
  await records.put('appointment', {
    ...visit,
    clinicLabel: clinic!,
    note: note!,
    reason: reason!,
    calendarEventSnapshot: {
      ...visit.calendarEventSnapshot!,
      title: calendarTitle!,
    },
  });
  await records.put(
    'health_observation',
    healthObservation('obs-1', only('health_observation'), at),
  );
  await records.put('symptom_entry', {
    ...meta('symptom-1'),
    description: only('symptom_entry'),
    status: 'active',
  });
  await records.put('medication_definition', {
    ...medicationDefinition('medication-1', at),
    displayText: only('medication_definition'),
  });
  await records.put('dose_event', {
    ...importedDoseEvent('dose-1', at, 'taken'),
    dose: { amount: 1, unit: only('dose_event') },
  });
  await records.put('medication_assertion', {
    ...meta('assertion-1'),
    assertionKind: 'current_medication_confirmation',
    confirmedByUserId: 'user-1',
    medicationName: only('medication_assertion'),
  });
  await records.put('encounter', {
    ...meta('encounter-1'),
    encounterKind: 'outpatient',
    summary: only('encounter'),
  });
  const questionId = 'synthetic-question-1';
  await createVisitQuestionRecordRepository(database).saveManual({
    appointmentId: 'appointment-1',
    questionId,
    expectedQuestionRevision: (await readVisitQuestionRevision(
      database,
      questionId,
    ))!,
    answer: only('visit_question_record'),
  });
  await records.put('visit_brief', {
    ...meta('brief-1', ['source-1']),
    encounterId: 'encounter-1',
    summary: only('visit_brief'),
    questionIds: [],
    evidenceSpanIds: ['span-1'],
    medicationAssertionIds: [],
  });
  await records.put('source_record', {
    ...audioSource('audio-1'),
    title: recordingTitle,
    recordingDurationMs: 5000,
  });
  await records.transcripts.append([
    transcriptSegment('audio-1', only('transcript_segment')),
  ]);
  await records.put('source_record', {
    ...imported('document-1'),
    sourceKind: 'medical_document',
    title: only('source_record'),
    contentHash: 'sha256:' + 'b'.repeat(64),
  });
  const documentText = only('evidence_span');
  await records.put('evidence_span', {
    ...imported('document-span-1', ['document-1']),
    sourceRecordId: 'document-1',
    text: documentText,
    locator: {
      kind: 'text_range',
      startOffset: 0,
      endOffset: documentText.length,
    },
  });
  const research = createResearchArtifactStorage(database);
  await research.append(
    [
      {
        createdAt: at,
        originFeature: 'rag',
        providerId: null,
        modelId: null,
        generatedText: null,
        source: {
          kind: 'publication',
          title: researchMarker,
          url: 'https://europepmc.org/article/MED/123',
          status: 'historical_snapshot',
          retrievedAt: at,
        },
      },
    ],
    await research.currentGeneration(),
  );
  return records;
}
