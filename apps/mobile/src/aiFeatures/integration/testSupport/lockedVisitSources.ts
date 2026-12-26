import {
  EvidenceSpanSchema,
  SourceRecordSchema,
  VisitQuestionCreateSchema,
} from '@orot/domain';
import {
  createManualHistoryRepository,
  insertMeal,
  readMealPeriod,
} from '@orot/storage';
import {
  food,
  hash,
  mealWith,
  photo,
} from '../../../../../../packages/storage/__tests__/mealStorageSupport';
import {
  appointment,
  evidenceSpan,
  sourceRecord,
} from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { isPeriodSummarySource } from '../../../diseaseHypotheses/savedSummaries';
import { mealModelFact } from '../../../healthEvidence/mealRecordEvidence';
import { SqlCipherAgentMemoryStorage } from '../../../storage/agentMemoryStorage';
import { markCurrentVisitPeriod } from '../../../storage/legacyVisitPeriodQuarantine';
import { createResearchArtifactStorage } from '../../../storage/researchArtifactStorage';
import { setup } from '../../../storage/testSupport/conversationHistoryDisplayFixture';
import {
  result,
  session,
} from '../../../storage/testSupport/savedResearchOverOneRecord';
import { fingerprint } from '../evidenceUtils';
import { memoryRecord } from './featureServiceFixtures';

const at = '2026-10-03T03:00:00.000Z';
const photoReply = `photo-reply:${'3'.repeat(32)}`;
export const visitSourceKinds = [
  'span',
  'period',
  'meal',
  'photo',
  'answer',
  'summary',
  'research',
] as const;
export type VisitSourceKind = (typeof visitSourceKinds)[number];

/** One saved question for each kind of source, a memory and a history entry. */
export async function seedVisitSources(
  file: string,
  model: { readonly providerId: string; readonly modelId: string },
) {
  const f = await setup(file);
  const { db, repository: records } = f;
  await records.put('appointment', appointment);
  await records.put('source_record', SourceRecordSchema.parse(sourceRecord));
  await records.put('evidence_span', EvidenceSpanSchema.parse(evidenceSpan));
  const pictures = [photo('lunch', 0, hash('c'))];
  const lunch = food({ name: 'Synthetic lunch' });
  await insertMeal(
    db,
    { ...mealWith('lunch', pictures), occurredAt: at, menuItems: [lunch] },
    pictures,
  );
  const eaten = await readMealPeriod(db, {
    fromInclusive: at,
    toExclusive: '2026-10-03T03:00:00.001Z',
    limit: 1,
  });
  const meal = eaten.records[0]!;
  await f.storage.writeDirectPhotoReply(
    'selected',
    0,
    {
      id: photoReply,
      photoCount: 1,
      submittedAt: at,
      createdAt: at,
      authoredCaption: 'Synthetic caption',
      text: 'Synthetic reply',
    },
    () => true,
  );
  await f.save('answer', {
    sources: [f.personal],
    citations: [f.personal.reference],
    ...model,
  });
  await f.summaryStorage.append({ ...f.saved, id: 'summary', ...model });
  const research = createResearchArtifactStorage(db);
  await research.append(
    [{ ...result([f.personal]), ...model }],
    await research.currentGeneration(),
    undefined,
    session,
  );
  const period = f.saved.sources.find(isPeriodSummarySource);
  if (!period) throw new Error('No period.');
  const { scope, revision, deletionGeneration } = period;
  const cited: Record<VisitSourceKind, object> = {
    span: { evidenceSpanIds: [evidenceSpan.id] },
    period: { healthContextSources: [{ scope, revision, deletionGeneration }] },
    meal: {
      conversationSources: [
        {
          kind: 'meal_record',
          id: meal.id,
          occurredAt: meal.occurredAt,
          revision: fingerprint({
            ...mealModelFact(meal),
            occurredAt: meal.occurredAt,
          }),
          label: 'Synthetic lunch',
        },
      ],
    },
    photo: {
      conversationSources: [
        {
          kind: 'conversation_photo',
          id: `${photoReply}#1`,
          occurredAt: at,
          revision: 'sent-jpeg-v1',
          label: 'Synthetic photo',
          observation: 'Synthetic observation',
        },
      ],
    },
    answer: {
      generatedArtifactSources: [
        {
          kind: 'generated_conversation',
          type: 'conversation_turn',
          id: 'answer',
          revision: fingerprint(await f.storage.read('answer')),
        },
      ],
    },
    summary: {
      generatedArtifactSources: [
        {
          kind: 'generated_summary',
          type: 'symptom_summary',
          id: 'summary',
          revision: fingerprint(await f.summaryStorage.read('summary')),
        },
      ],
    },
    research: {
      generatedArtifactSources: [
        {
          kind: 'generated_research',
          type: 'research_web_explanation',
          id: 'research-1',
          revision: fingerprint(await research.read(1)),
        },
      ],
    },
  };
  const reviewedAt = '2026-10-07T00:00:00Z';
  for (const kind of visitSourceKinds) {
    const visit = { ...appointment, id: `visit-${kind}` };
    await records.put('appointment', visit);
    const question = VisitQuestionCreateSchema.parse({
      id: `question-${kind}`,
      effectiveAt: appointment.effectiveAt,
      recordedAt: reviewedAt,
      ingestedAt: reviewedAt,
      provenance: {
        origin: 'derived',
        sourceRecordIds: [kind === 'span' ? sourceRecord.id : visit.id],
      },
      reviewState: { status: 'reviewed', reviewerId: 'local-user', reviewedAt },
      questionText: `Synthetic question about a ${kind}`,
      rationale: 'Synthetic reason',
      priority: 'routine',
      evidenceSpanIds: [],
      appointmentId: visit.id,
      position: 1,
      ...cited[kind],
    });
    await records.transaction(async (writer, tx) => {
      await writer.put('visit_question', question);
      await markCurrentVisitPeriod(tx!, question);
    });
  }
  await new SqlCipherAgentMemoryStorage(db).append(memoryRecord(1));
  await createManualHistoryRepository(db).create({
    kind: 'note',
    title: 'Synthetic entry',
    details: 'Synthetic details',
    effectiveDate: { status: 'unknown' },
  });
  f.close();
}
