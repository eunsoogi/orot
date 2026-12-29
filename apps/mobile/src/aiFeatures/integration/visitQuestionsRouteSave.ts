import { DEFAULT_MULTI_AGENT_BUDGET } from '@orot/agent-runtime';
import { questionListNotes } from '../../nextVisitQuestions/questionListNotes';
import { readQuestionGeneration } from './savedVisitQuestionGeneration';
import { createCurrentVisitCitations } from './visitQuestionsRouteEvidence';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { Appointment } from '@orot/domain';
import {
  localEvidenceFingerprint,
  visitQuestionCitationKey,
} from '../../agent/visitQuestions/evidence';
import {
  VisitAppointmentChangedError,
  VisitQuestionRefusedError,
  type RefusedVisitQuestion,
} from '../../agent/visitQuestions/saveRefusal';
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
  readonly validateGeneratedArtifact?: (
    reference: VisitQuestionEvidenceItem,
    signal: AbortSignal,
  ) => Promise<boolean>;
}

export interface VisitQuestionRouteSaveResult extends SaveReviewedQuestionsResult<VisitQuestionEvidenceItem> {
  readonly validateSource: (
    reference: VisitQuestionEvidenceItem,
    signal: AbortSignal,
  ) => Promise<boolean>;
}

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
  const generatedAliases = new Map<string, VisitQuestionEvidenceItem>();
  const context = await prepareUpcomingVisitQuestionContext({
    now: new Date().toISOString(),
    appointmentId: input.appointment.id,
    maxEvidenceItems: DEFAULT_MULTI_AGENT_BUDGET.maxEvidenceItems,
    forSave: true,
    validateGeneratedArtifact: async citation => {
      const controller = new AbortController();
      return Boolean(
        input.validateGeneratedArtifact &&
        (await input.validateGeneratedArtifact(
          generatedAliases.get(visitQuestionCitationKey(citation)) ?? citation,
          controller.signal,
        )),
      );
    },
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
    ...{ generatedAliases, resolveSource: input.resolveSource },
    metadata: context.evidence.metadataByCitation,
    loadCitedSource: context.loadCitedSource,
  });
  const reviewed: VisitQuestionCandidate[] = [];
  const refused: RefusedVisitQuestion[] = [];
  for (const question of input.questions) {
    // A saved question keeps its stored citations: changed or missing records
    // must not make the person delete it, so none are looked up again.
    if (question.identity?.expectedRevision) {
      reviewed.push(question);
      continue;
    }
    try {
      const generatedArtifactContext = current.context(question);
      reviewed.push({
        ...(question.identity ? { identity: question.identity } : {}),
        ...(question.kind ? { kind: question.kind } : {}),
        questionText: question.questionText,
        rationale: question.rationale,
        priority: question.priority,
        citations: await current.citations(question),
        ...(generatedArtifactContext.length
          ? { generatedArtifactContext }
          : {}),
      });
    } catch (error) {
      if (!(error instanceof VisitQuestionRefusedError) || !question.identity)
        throw error;
      refused.push({ id: question.identity.id, reason: error.reason });
    }
  }

  const { generationMetadata } = input;
  const result = {
    ...questionListNotes(),
    validateSource: async (
      reference: VisitQuestionEvidenceItem,
      signal: AbortSignal,
    ) => !signal.aborted && (await context.revalidateEvidence([reference])),
  };
  // Without any question left there is no list to save, and none to replace.
  if (!reviewed.length)
    return { ...result, questions: [], refused, memoryStatus: 'saved' };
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
    ...result,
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
    refused: [...refused, ...saved.refused],
    memoryStatus: saved.memoryStatus,
  };
}
