import { createNonPeriodVisitMemoryWitness } from '../../storage/nonPeriodVisitMemoryAttestation';
import type { AgentMemoryInput } from '@orot/agent-memory';
import type { AgentMemoryService } from '@orot/agent-memory';
import { VisitQuestionCreateSchema } from '@orot/domain';
import type {
  Appointment,
  VisitQuestion,
  VisitQuestionCreate,
} from '@orot/domain';
import { visitQuestionCitationKey } from './evidence';
import type { VisitQuestionEvidenceCollection } from './evidenceCollection';
import type {
  VisitQuestionCandidate,
  VisitQuestionEvidenceItem,
} from './taskContract';
import { visitQuestionMemorySnapshot } from './visitQuestionMemorySnapshot';

function uniqueValues(values: readonly string[]): string[] {
  return [...new Set(values)];
}

export function createReviewedVisitQuestionRecord(input: {
  readonly appointment: Appointment;
  readonly appointmentId: string;
  readonly question: VisitQuestionCandidate;
  readonly position: number;
  readonly previousEffectiveAt?: string;
  readonly now: string;
  readonly metadataByCitation: VisitQuestionEvidenceCollection['metadataByCitation'];
  readonly legacyRecord?: VisitQuestion;
  readonly generation?: VisitQuestion['generation'];
}): VisitQuestionCreate {
  const sourceRecordIds = uniqueValues([
    input.appointmentId,
    ...input.question.citations.flatMap(citation => {
      const metadata = input.metadataByCitation.get(
        visitQuestionCitationKey(citation),
      );
      if (!metadata)
        throw new Error('The reviewed evidence reference is unavailable.');
      return metadata.sourceRecordIds;
    }),
  ]);
  const evidenceSpanIds = uniqueValues(
    input.question.citations.flatMap(citation => {
      const metadata = input.metadataByCitation.get(
        visitQuestionCitationKey(citation),
      );
      return metadata?.evidenceSpanId ? [metadata.evidenceSpanId] : [];
    }),
  );
  const healthContextSources = input.question.citations.flatMap(citation => {
    const source = input.metadataByCitation.get(
      visitQuestionCitationKey(citation),
    )?.healthContextSource;
    return source ? [source] : [];
  });
  // A photo or meal keeps its saved label even after the source is deleted.
  const conversationSources = input.question.citations
    .flatMap(citation => {
      const source = input.metadataByCitation.get(
        visitQuestionCitationKey(citation),
      )?.conversationSource;
      return source ? [source] : [];
    })
    .filter(
      (source, index, all) =>
        all.findIndex(c => c.kind === source.kind && c.id === source.id) ===
        index,
    );
  const generatedArtifactSources = [
    ...input.question.citations,
    ...(input.question.generatedArtifactContext ?? []),
  ]
    .flatMap(citation => {
      const source = input.metadataByCitation.get(
        visitQuestionCitationKey(citation),
      )?.generatedArtifactSource;
      return source ? [source] : [];
    })
    .filter(
      (source, index, all) =>
        all.findIndex(
          candidate =>
            candidate.kind === source.kind && candidate.id === source.id,
        ) === index,
    );

  // The local app has no user account ID; this marks an explicit on-device human review.
  return VisitQuestionCreateSchema.parse({
    id: input.question.identity!.id,
    // Revisiting a list under the same ID cannot relabel an already saved question.
    effectiveAt: input.previousEffectiveAt ?? input.appointment.effectiveAt,
    recordedAt: input.now,
    ingestedAt: input.now,
    provenance: input.legacyRecord?.provenance ?? {
      origin: 'derived',
      sourceRecordIds,
    },
    reviewState: {
      status: 'reviewed',
      reviewerId: 'local-user',
      reviewedAt: input.now,
    },
    ...(input.generation ? { generation: input.generation } : {}),
    questionText: input.question.questionText.trim(),
    rationale: input.question.rationale.trim(),
    priority: input.question.priority,
    ...(input.question.kind ? { kind: input.question.kind } : {}),
    evidenceSpanIds,
    ...(healthContextSources.length ? { healthContextSources } : {}),
    ...(generatedArtifactSources.length ? { generatedArtifactSources } : {}),
    ...(conversationSources.length ? { conversationSources } : {}),
    appointmentId: input.appointmentId,
    position: input.position,
  });
}

export async function saveReviewedVisitQuestionMemory(
  memory: Pick<AgentMemoryService, 'remember'> | undefined,
  appointment: Appointment,
  appointmentId: string,
  questions: readonly VisitQuestionCreate[],
  citations: readonly VisitQuestionEvidenceItem[],
  metadataByCitation: VisitQuestionEvidenceCollection['metadataByCitation'],
): Promise<'saved' | 'retry_required'> {
  if (!memory) return 'retry_required';
  const { sourceIds, text } = visitQuestionMemorySnapshot(questions);
  const sourceDates = new Map<string, string>([
    [appointmentId, appointment.effectiveAt],
  ]);
  for (const citation of citations) {
    const metadata = metadataByCitation.get(visitQuestionCitationKey(citation));
    for (const sourceDate of metadata?.sourceDates ?? []) {
      if (sourceIds.includes(sourceDate.sourceId))
        sourceDates.set(sourceDate.sourceId, sourceDate.date);
    }
  }

  try {
    const input: AgentMemoryInput = {
      memoryKey: `visit-question-review:${appointmentId}`,
      kind: 'reviewed_interaction',
      importance: 0.75,
      text,
      provenance: {
        sourceIds,
        sourceReferences: questions.map(question => ({
          kind: 'visit_question',
          id: question.id,
        })),
        sourceDates: [...sourceDates].map(([sourceId, date]) => ({
          sourceId,
          date,
        })),
        reviewState: 'human_reviewed',
      },
    };
    const witness = createNonPeriodVisitMemoryWitness(appointment, questions);
    if (witness) await memory.remember(input, witness);
    else await memory.remember(input);
    return 'saved';
  } catch {
    // The reviewed list is already durable; the stable memory key makes a later retry safe.
    return 'retry_required';
  }
}
