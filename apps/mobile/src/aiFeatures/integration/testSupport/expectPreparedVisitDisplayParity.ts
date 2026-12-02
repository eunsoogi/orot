import {
  appointment,
  candidate,
} from '../../../agent/visitQuestions/testing/persistenceFixtures';
import { createInlineVisitReview } from '../../../nextVisitQuestions/inlineVisitReview';
import type { prepareConversationVisitRetention } from '../prepareConversationVisitRetention';
import type { prepareOwnedVisitQuestionFact } from '../prepareOwnedVisitQuestionFact';

/** The same retained turn must stop releasing evidence when its visible candidate changes. */
export async function expectPreparedVisitDisplayParity(
  read: () => ReturnType<typeof prepareOwnedVisitQuestionFact>,
  setDisplayedQuestion: (text: string) => void,
  original: string,
) {
  const prepared = await read();
  expect(prepared?.content).toBe(
    'prepared_visit_questions: ' + JSON.stringify({ questions: [original] }),
  );
  const signal = new AbortController().signal;
  expect(await prepared?.revalidate(signal)).toBe(true);
  setDisplayedQuestion('Synthetic local edit');
  expect(await prepared?.revalidate(signal)).toBe(false);
  expect(await read()).toBeUndefined();
  setDisplayedQuestion(original);
  expect(await prepared?.revalidate(signal)).toBe(false);
  const next = await read();
  expect(next).toBeDefined();
  return next;
}

/** Stock generated review and its stable retained candidate identity. */
export function generatedVisitFixtureResult() {
  const generatedReview = createInlineVisitReview(
    'session:turn',
    [],
    [candidate],
    [],
    () => candidate.identity!.id,
  );
  return {
    status: 'ready',
    appointment,
    review: generatedReview,
    selectedAi: { provider: { id: 'provider' }, modelId: 'model' },
    generation: {
      status: 'ready',
      questions: [candidate],
      caveats: [],
      validateSource: async () => true,
    },
  } as unknown as Parameters<
    typeof prepareConversationVisitRetention
  >[0]['result'];
}
