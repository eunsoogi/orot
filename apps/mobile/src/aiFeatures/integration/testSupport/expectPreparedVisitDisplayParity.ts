import { retainedFixtureSpan } from './retainedFixtureSpan';
import { createComposerPreparedVisitReceipt } from '../../../ragConversation/composerPreparedVisitReceipt';
import type { DisplayMessage } from '../../../ragConversation/conversationDisplayMessage';
import {
  appointment,
  candidate,
} from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { createInlineVisitReview } from '../../../nextVisitQuestions/inlineVisitReview';
import type { prepareConversationVisitRetention } from '../prepareConversationVisitRetention';
import type { prepareOwnedVisitQuestionFact } from '../prepareOwnedVisitQuestionFact';

/** The same retained turn must stop releasing evidence when its visible candidate changes. */
export async function expectPreparedVisitDisplayParity(
  read: () => ReturnType<typeof prepareOwnedVisitQuestionFact>,
  setDisplayedQuestion: (text: string) => void,
  original: string,
  second: string,
  reorder: () => void,
) {
  const prepared = await read();
  expect(prepared?.content).toBe(
    'prepared_visit_questions: ' +
      JSON.stringify({ questions: [original, second] }),
  );
  const signal = new AbortController().signal;
  expect(await prepared?.revalidate(signal)).toBe(true);
  reorder();
  expect(await prepared?.revalidate(signal)).toBe(false);
  const reordered = await read();
  expect(reordered?.content).toBe(
    'prepared_visit_questions: ' +
      JSON.stringify({ questions: [second, original] }),
  );
  expect(await reordered?.revalidate(signal)).toBe(true);
  reorder();
  expect(await reordered?.revalidate(signal)).toBe(false);
  setDisplayedQuestion('Synthetic local edit');
  expect(await prepared?.revalidate(signal)).toBe(false);
  expect(await read()).toBeUndefined();
  setDisplayedQuestion(original);
  expect(await prepared?.revalidate(signal)).toBe(false);
  const next = await read();
  expect(next).toBeDefined();
  return next;
}

export const secondGeneratedCandidate = {
  ...candidate,
  identity: { id: 'second-generated-visit-question' },
  questionText: 'Second generated synthetic question',
};
const candidates = [candidate, secondGeneratedCandidate];

/** Use the same stable IDs for the stock review, durable artifact and displayed fixture. */
function generatedVisitReview() {
  const ids = candidates.map(question => question.identity!.id);
  return createInlineVisitReview('session:turn', [], candidates, [], () =>
    ids.shift()!,
  );
}

export function generatedVisitFixtureResult(visit = appointment) {
  return {
    status: 'ready',
    appointment: visit,
    review: generatedVisitReview(),
    selectedAi: { provider: { id: 'provider' }, modelId: 'model' },
    generation: {
      status: 'ready',
      questions: candidates,
      caveats: [],
      retainedSource: retainedFixtureSpan,
    },
  } as unknown as Parameters<
    typeof prepareConversationVisitRetention
  >[0]['result'];
}

export function createGeneratedVisitDisplay(current: () => boolean) {
  const review = generatedVisitReview();
  let items = review.items;
  const messages = (): DisplayMessage[] => [
    {
      id: 1,
      role: 'assistant',
      content: '준비했어요',
      retainedTurnId: 'turn',
      visitQuestions: {
        appointment,
        review: { ...review, items },
      },
    },
  ];
  const selected = createComposerPreparedVisitReceipt({
    mountedSession: 7,
    original: messages(),
    messages,
    lease: () => ({ id: 'session', version: 0 }),
    current,
  })!.select(appointment)!;
  return {
    orderQuestions: selected.orderQuestions,
    editFirstQuestion(text: string) {
      items = items.map(item =>
        item.question.identity?.id === candidate.identity?.id
          ? { ...item, question: { ...item.question, questionText: text } }
          : item,
      );
    },
    reverse() {
      items = [...items].reverse();
    },
  };
}
