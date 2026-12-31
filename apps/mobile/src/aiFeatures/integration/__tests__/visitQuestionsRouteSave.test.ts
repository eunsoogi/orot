import type { EvidenceReference } from '@orot/agent-runtime';
import { saveVisitQuestionRoute } from '../visitQuestionsRouteSave';
import {
  appointment,
  citation,
  savedQuestion,
  sourceAlias,
  preparedContext,
} from '../testSupport/visitQuestionsRouteSaveFixtures';

test('stores the resolved generated parent identity from a review alias', async () => {
  const original = citation({
    sourceKind: 'generated_artifact',
    sourceId: 'turn',
    evidenceId: 'turn',
    sourceRevision: 'rev',
    evidenceRevision: 'rev',
    locator: { kind: 'generated_artifact', type: 'conversation_turn' },
  });
  const alias = sourceAlias(original);
  const context = preparedContext();
  const result = await saveVisitQuestionRoute(
    {
      appointment,
      questions: [savedQuestion(alias)],
      caveats: [],
      expectedSavedQuestions: [],
      resolveSource: () => original,
    },
    () => syntheticContextModule(context),
  );
  expect(result.questions[0]?.citations[0]).toMatchObject({
    sourceId: 'turn',
    evidenceId: 'turn',
    locator: original.locator,
  });
  expect([...context.evidence.metadataByCitation.values()]).toEqual([
    expect.objectContaining({
      generatedArtifactSource: {
        kind: 'generated_conversation',
        type: 'conversation_turn',
        id: 'turn',
        revision: 'rev',
      },
    }),
  ]);
});

test('saves a restored citation with the revisions that it was written from', async () => {
  const reviewedCitation = citation();
  const context = preparedContext(reviewedCitation);

  const result = await saveVisitQuestionRoute(
    {
      appointment,
      questions: [savedQuestion(sourceAlias(reviewedCitation))],
      caveats: [],
      expectedSavedQuestions: [],
      resolveSource: () => reviewedCitation as EvidenceReference,
    },
    () => syntheticContextModule(context),
  );

  expect(result.questions[0]?.citations).toEqual([reviewedCitation]);
  expect(context.saveReviewedQuestions).toHaveBeenCalledTimes(1);
  expect(context.saveReviewedQuestions).toHaveBeenCalledWith(
    expect.any(Array),
    [],
    undefined,
    undefined,
  );
});

test('reloads an exact cited identity without ranking the record library again', async () => {
  const reviewedCitation = citation();
  const context = preparedContext(reviewedCitation);
  await saveVisitQuestionRoute(
    {
      appointment,
      questions: [savedQuestion(reviewedCitation)],
      caveats: [],
      expectedSavedQuestions: [],
      resolveSource: () => reviewedCitation,
    },
    () => syntheticContextModule(context),
  );
  expect(context.loadCitedSource).toHaveBeenCalledWith(
    reviewedCitation,
    undefined,
  );
  expect(context.searchEvidence).not.toHaveBeenCalled();
  expect(context.saveReviewedQuestions).toHaveBeenCalledTimes(1);
});

function syntheticContextModule(context: ReturnType<typeof preparedContext>) {
  return Promise.resolve({
    prepareUpcomingVisitQuestionContext: async () => context as never,
  });
}
