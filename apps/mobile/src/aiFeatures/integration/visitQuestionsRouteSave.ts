import { DEFAULT_MULTI_AGENT_BUDGET } from '@orot/agent-runtime';
import { questionListNotes } from '../../nextVisitQuestions/questionListNotes';
import { readQuestionGeneration } from './savedVisitQuestionGeneration';
import { createCurrentVisitCitations } from './visitQuestionsRouteEvidence';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { Appointment } from '@orot/domain';
import { localEvidenceFingerprint } from '../../agent/visitQuestions/evidence';
import { VisitAppointmentChangedError } from '../../agent/visitQuestions/saveRefusal';
import { sameVisitAppointment } from '../../agent/visitQuestions/visitAppointmentRevision';
import type {
  VisitQuestionCandidate,
  VisitQuestionEvidenceItem,
} from '../../agent/visitQuestions/taskContract';
import type {
  EvidenceCaveat,
  NextVisitQuestion,
  SaveReviewedQuestionsResult,
} from '../../nextVisitQuestions/types';

export interface VisitQuestionRouteSaveInput {
  readonly appointment: Appointment;
  readonly questions: readonly NextVisitQuestion<VisitQuestionEvidenceItem>[];
  readonly caveats: readonly EvidenceCaveat[];
  readonly generationMetadata?: import('../../nextVisitQuestions/types').VisitQuestionGenerationMetadata;
  readonly expectedSavedQuestions: readonly {
    readonly id: string;
    readonly revision: string;
  }[];
  readonly resolveSource: (
    reference: EvidenceReference,
  ) => EvidenceReference | undefined;
}

export type VisitQuestionRouteSaveResult =
  SaveReviewedQuestionsResult<VisitQuestionEvidenceItem>;

type VisitQuestionContextModule = Pick<
  typeof import('../../agent/visitQuestions/localContext'),
  'prepareUpcomingVisitQuestionContext'
>;
type VisitQuestionContextLoader = () => Promise<VisitQuestionContextModule>;

export async function saveVisitQuestionRoute(
  input: VisitQuestionRouteSaveInput,
  loadContext: VisitQuestionContextLoader = () =>
    import('../../agent/visitQuestions/localContext'),
): Promise<VisitQuestionRouteSaveResult> {
  // Keep local context loading lazy in production while tests supply synthetic records.
  const { prepareUpcomingVisitQuestionContext } = await loadContext();
  const context = await prepareUpcomingVisitQuestionContext({
    now: new Date().toISOString(),
    appointmentId: input.appointment.id,
    maxEvidenceItems: DEFAULT_MULTI_AGENT_BUDGET.maxEvidenceItems,
    forSave: true,
  });
  if (
    context.status !== 'ready' ||
    !sameVisitAppointment(context.appointment, input.appointment)
  ) {
    throw new VisitAppointmentChangedError(
      'The current appointment changed before save.',
    );
  }
  if (!(context.evidence.metadataByCitation instanceof Map))
    throw new Error('The evidence context cannot retain cited sources.');

  const current = createCurrentVisitCitations({
    resolveSource: input.resolveSource,
    metadata: context.evidence.metadataByCitation,
    loadCitedSource: context.loadCitedSource,
  });
  const reviewed: VisitQuestionCandidate[] = [];
  for (const question of input.questions) {
    // A saved question keeps its stored citations, so none are looked up again.
    if (question.identity?.expectedRevision) {
      reviewed.push(question);
      continue;
    }
    const generatedArtifactContext = current.context(question);
    reviewed.push({
      ...(question.identity ? { identity: question.identity } : {}),
      ...(question.kind ? { kind: question.kind } : {}),
      questionText: question.questionText,
      rationale: question.rationale,
      priority: question.priority,
      citations: await current.citations(question),
      ...(generatedArtifactContext.length ? { generatedArtifactContext } : {}),
    });
  }

  const { generationMetadata } = input;
  const notices = generationMetadata?.localNotices;
  const saved = await context.saveReviewedQuestions(
    reviewed,
    input.expectedSavedQuestions,
    generationMetadata?.caveats,
    generationMetadata?.questionIds,
    // Only a generation with app-written photo or meal lines passes them.
    ...(notices?.length ? ([notices] as const) : []),
  );
  const late = new Set(saved.refused.map(({ id }) => id));
  // Only accepted persisted rows own these notes, in committed list order.
  const committedNotes = questionListNotes(
    ...saved.questions.map(row => {
      const { caveats, notices: localNotices } = readQuestionGeneration(row);
      return { caveats, localNotices };
    }),
  );
  return {
    ...committedNotes,
    questions: reviewed
      .filter(question => !question.identity || !late.has(question.identity.id))
      .map((question, index) => {
        const row = saved.questions[index]!;
        const revision = localEvidenceFingerprint(row);
        return {
          ...question,
          identity: { id: row.id, expectedRevision: revision },
          ...(question.legacySource
            ? { legacySource: { id: row.id, revision } }
            : {}),
        };
      }),
    refused: saved.refused,
    memoryStatus: saved.memoryStatus,
  };
}
