import { HealthObservationSchema, SymptomEntrySchema } from '@orot/domain';
import { chunkStructuredRecord } from '@orot/rag';
import {
  createVisitQuestionRecordRepository,
  readVisitQuestionRevision,
  type RecordMap,
  type RecordRepository,
  type SqlDatabase,
} from '@orot/storage';
import {
  mapRagHitToVisitQuestionEvidence,
  visitQuestionCitationKey,
} from '../../agent/visitQuestions/evidence';
import { saveReviewedVisitQuestions } from '../../agent/visitQuestions/persistence';
import {
  candidate,
  input,
  now,
  repository,
} from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { visitAppointmentRevision } from '../../agent/visitQuestions/visitAppointmentRevision';
import { mapBloodPressureCorrelation } from '../../healthkit/bloodPressure/mapper';
import { correlation } from '../../healthkit/bloodPressure/testSupport';
import { commitHealthKitChanges } from '../../healthkit/commitHealthKitChanges';
import { commonObservationRecordId } from '../../healthkit/commonObservations/mapper';
import { applyDefinitionSnapshot } from '../../healthkit/medications/definitions';
import { mapDoseEvent } from '../../healthkit/medications/doseEventMapper';
import { medicationDefinitionId } from '../../healthkit/medications/syncIdentity';
import {
  doseSample,
  medication,
} from '../../healthkit/medications/testSupport';

export type Cited =
  | 'a heart rate from Apple Health'
  | 'a blood pressure from Apple Health'
  | 'a medication from Apple Health'
  | 'a dose from Apple Health'
  | 'a resting heart rate kept from AI'
  | 'a typed measurement'
  | 'a typed symptom';
type Kind =
  | 'health_observation'
  | 'medication_definition'
  | 'dose_event'
  | 'symptom_entry';
type Row = { [K in Kind]: { kind: K; record: RecordMap[K] } }[Kind];

const at = '2026-10-02T00:00:00Z';
const heartRate = (
  sample: string | undefined,
  amount = 72,
  resting = false,
): Row => ({
  kind: 'health_observation',
  record: HealthObservationSchema.parse({
    id: sample
      ? commonObservationRecordId(
          resting ? 'restingHeartRate' : 'heartRate',
          sample,
        )
      : 'typed-measurement',
    effectiveAt: at,
    ingestedAt: at,
    ...(!sample && { recordedAt: at }),
    provenance: sample
      ? {
          origin: 'imported',
          sourceRecordIds: [sample],
          source: { system: 'healthkit' },
        }
      : { origin: 'user_reported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
    observationKind: 'measurement',
    concept: resting ? 'resting_heart_rate' : 'heart_rate',
    value: { kind: 'quantity', amount, unit: 'count/min' },
  }),
});
const symptom = (id: string, sources: string[] = []): Row => ({
  kind: 'symptom_entry',
  record: SymptomEntrySchema.parse({
    id,
    effectiveAt: at,
    recordedAt: at,
    ingestedAt: at,
    provenance: {
      origin: sources.length ? 'derived' : 'user_reported',
      sourceRecordIds: sources,
    },
    reviewState: { status: 'unreviewed' },
    description: 'Citedsymptom',
    status: 'active',
  }),
});
const bloodPressure = (id?: string): Row[] =>
  mapBloodPressureCorrelation(correlation(id), at).observations.map(record => ({
    kind: 'health_observation',
    record,
  }));
const concept = 'cited-concept';
const simple: { [cited in Cited]?: () => Row[] } = {
  'a heart rate from Apple Health': () => [heartRate('cited-sample')],
  'a blood pressure from Apple Health': () => bloodPressure(),
  'a dose from Apple Health': () => [
    {
      kind: 'dose_event',
      record: mapDoseEvent(doseSample('taken', 'Health'), at),
    },
  ],
  'a resting heart rate kept from AI': () => [
    heartRate('resting-sample', 58, true),
  ],
  'a typed measurement': () => [heartRate(undefined)],
  'a typed symptom': () => [symptom('typed-symptom')],
};

/** The rows that an import or the person stored. The last one is cited. */
async function putCited(records: RecordRepository, cited: Cited) {
  if (cited === 'a medication from Apple Health') {
    await applyDefinitionSnapshot(
      records,
      {
        availability: 'available',
        status: 'completed',
        completeSnapshot: false,
        medications: [medication(concept, 'Citedmedicine')],
      } as never,
      () => at,
    );
    const id = medicationDefinitionId(concept);
    const record = (await records.get('medication_definition', id))!;
    return [{ kind: 'medication_definition', record }] satisfies Row[];
  }
  const rows = simple[cited]!();
  for (const row of rows) await records.put(row.kind, row.record as never);
  return rows;
}

export const citingQuestion = {
  id: 'citing-question',
  marker: 'Markerquestion',
  text: 'Markerquestion 이 기록을 어떻게 볼까요?',
  answerMarker: 'Markerreply',
} as const;

/** A question over one stored row, saved by the app's own writer. */
export async function saveCitingQuestion(
  records: RecordRepository,
  cited: Cited,
  appointmentId: string,
) {
  const rows: Row[] = await putCited(records, cited);
  const row = rows.at(-1)!;
  const { item, metadata } = await mapRagHitToVisitQuestionEvidence(records, {
    chunk: chunkStructuredRecord(row.kind, row.record as never),
    score: 1,
    lexicalRank: 1,
    vectorRank: 1,
  });
  const appointment = (await records.get('appointment', appointmentId))!;
  await saveReviewedVisitQuestions({
    ...input(repository()),
    repository: records,
    appointmentId,
    now,
    expectedAppointmentRevision: visitAppointmentRevision(appointment),
    expectedSavedQuestions: [],
    questions: [
      {
        ...candidate,
        identity: { id: citingQuestion.id },
        questionText: citingQuestion.text,
        citations: [item],
      },
    ],
    evidence: {
      batch: { items: [item], coverage: [], conflicts: [] },
      metadataByCitation: new Map([[visitQuestionCitationKey(item), metadata]]),
      memoryStatus: 'not_searched',
    },
  } as never);
  return { ...row, rows };
}

/** The person's own answer to it, which copies the sources of the question. */
export async function answerCitingQuestion(
  database: SqlDatabase,
  appointmentId: string,
) {
  await createVisitQuestionRecordRepository(database, {
    clock: () => now,
  }).saveManual({
    appointmentId,
    questionId: citingQuestion.id,
    expectedQuestionRevision: (await readVisitQuestionRevision(
      database,
      citingQuestion.id,
    ))!,
    answer: `${citingQuestion.answerMarker} 의사가 괜찮다고 했어요.`,
  });
}

export type Removal =
  'deleted' | 'deleted with its whole reading' | 'replaced by a new sample';

/** What a sync writes when Apple Health no longer has the cited sample. A
 * changed sample arrives as a new one with an ID of its own. */
export async function removeCited(
  records: RecordRepository,
  row: Row & { readonly rows?: readonly Row[] },
  how: Removal = 'deleted',
) {
  const { rows = [row] } = row;
  const removed = how === 'deleted' ? [row] : rows;
  const added = how !== 'replaced by a new sample' ? [] : replacement(rows);
  await commitHealthKitChanges(records, async writer => {
    for (const { kind, record } of removed)
      await writer.delete(kind, record.id);
    for (const { kind, record } of added)
      await writer.put(kind, record as never);
    return removed.length;
  });
}
const replacement = (rows: readonly Row[]) =>
  rows.length > 1
    ? bloodPressure('new-correlation')
    : [heartRate('new-sample', 99)];

/** A record that AI made from a source and that still names it. */
export async function putDerivedFrom(
  records: RecordRepository,
  sourceId: string,
) {
  const row = symptom('derived-symptom', [sourceId]);
  await records.put(row.kind, row.record as never);
}
