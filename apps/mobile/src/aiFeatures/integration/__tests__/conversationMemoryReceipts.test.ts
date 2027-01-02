import { answerMemoryOutcome } from '../finishConversationWorkflow';
import { settleConversationMemoryReceipt } from '../conversationMemoryReceipts';
import type { RagConversationOutcome } from '../../../ragConversation/outcome';

const untrusted: RagConversationOutcome = {
  status: 'answer',
  answer: 'Unverified model text',
  citations: [],
};

it.each([
  [{ priorAnswer: 'saved', reportCommitted: false }, 'saved'],
  [{ priorAnswer: 'not_saved', reportCommitted: true }, 'generated-report'],
  [{ reportCommitted: false, reportRefused: true }, 'report-not-saved'],
  [{ reportCommitted: false }, 'not_attempted'],
] as const)(
  'a proven save is reported before a refused one: %j',
  (input, receipt) => {
    expect(settleConversationMemoryReceipt(input)).toBe(receipt);
  },
);

it('a kept answer replaces the text of the model, and nothing else does', () => {
  expect(answerMemoryOutcome(untrusted, 'saved')).toMatchObject({
    status: 'answer',
    answer: '이 기기의 기억에 저장했어요.',
    committedAnswerMemory: true,
  });
  expect(answerMemoryOutcome(untrusted, 'not_attempted')).toBe(untrusted);
});
