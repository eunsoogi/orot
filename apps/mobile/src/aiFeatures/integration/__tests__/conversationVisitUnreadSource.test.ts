import type { EvidenceCoverage } from '@orot/agent-runtime';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createConversationVisitTurn } from '../conversationVisitTurn';
import { defaultVisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';
import type { SelectedAiResolution } from '../provider';

jest.mock('../visitQuestionsRouteOperations', () => ({
  defaultVisitQuestionRouteOperations: {
    loadAppointment: jest.fn(async () => ({ id: 'appointment-1' })),
    generate: jest.fn(),
  },
}));

const unreadCard: EvidenceCoverage = {
  sourceKind: 'generated_artifact',
  searchedSourceIds: [],
  returnedCount: 0,
  gaps: ['prepared_visit_questions_unavailable'],
  truncated: false,
  resultLimit: 5,
  unavailable: true,
};

async function createCard(unreadCoverage?: readonly EvidenceCoverage[]) {
  jest.mocked(defaultVisitQuestionRouteOperations.generate).mockResolvedValue({
    status: 'ready',
    questions: [],
    caveats: [],
    validateSource: async () => true,
    ...(unreadCoverage ? { unreadCoverage } : {}),
  });
  const turn = createConversationVisitTurn({
    loadLocalData: jest.fn(),
    registry: new LocalEvidenceReferenceRegistry(),
    registerSource: jest.fn() as never,
    loadSaved: async () => ({
      status: 'ready',
      appointmentId: 'appointment-1',
      questions: [],
      caveats: [],
      restorationNotice: '',
    }),
  });
  return turn({
    question: 'synthetic request to rewrite visit questions',
    signal: new AbortController().signal,
    resolveSelectedAi: async () =>
      ({ status: 'ready' }) as SelectedAiResolution,
    confirmConsent: async () => false,
  });
}

/** A new visit question card built from At a Glance names a source the run
 * could not read in the app paragraph above the card, like a chat answer. */
test('names an unreadable source beside a newly generated visit card', async () => {
  const result = await createCard([unreadCard, unreadCard]);
  expect(result).toMatchObject({ status: 'answer', citations: [] });
  if (result.status !== 'answer') throw new Error('expected an answer');
  expect(result.answer).toContain(
    '다음 출처는 읽지 못해 답변에 반영하지 못했어요.\n한눈에 진료 질문',
  );
  expect(result.answer.match(/한눈에 진료 질문/g)).toHaveLength(1);
  expect(result.visitQuestions).toBeDefined();
});

test('keeps the plain card answer when every source was read', async () => {
  const result = await createCard();
  if (result.status !== 'answer') throw new Error('expected an answer');
  expect(result.answer).not.toContain('읽지 못해');
  expect(result.visitQuestions).toBeDefined();
});
