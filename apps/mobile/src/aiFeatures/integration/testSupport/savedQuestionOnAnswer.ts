import { VisitQuestionCreateSchema } from '@orot/domain';
import type { RecordRepository } from '@orot/storage';
import { viewClock } from './viewAnswerRecords';

/** A reviewed question of the visit that names an earlier answer as its source. */
export const saveQuestionOnAnswer = (records: RecordRepository, id: string) => {
  const now = viewClock.toISOString();
  return records.put(
    'visit_question',
    VisitQuestionCreateSchema.parse({
      id: 'question-on-answer',
      effectiveAt: now,
      recordedAt: now,
      ingestedAt: now,
      provenance: { origin: 'derived', sourceRecordIds: ['visit-1'] },
      reviewState: {
        status: 'reviewed',
        reviewerId: 'local-user',
        reviewedAt: now,
      },
      questionText: 'Synthetic question',
      rationale: 'Synthetic rationale',
      priority: 'routine',
      evidenceSpanIds: [],
      appointmentId: 'visit-1',
      position: 1,
      generatedArtifactSources: [
        {
          kind: 'generated_conversation',
          type: 'conversation_turn',
          id,
          revision: 'synthetic-revision',
        },
      ],
    }),
  );
};
