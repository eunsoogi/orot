import { prepareConversationRequest } from '../conversationRequestStart';
import { createEmptyConversation } from '../conversationEmptySession';
import { getRagConversationCopy } from '../copy';
import type { SavedHistoryDisplayItem } from '../conversationSavedHistoryDisplay';

const saved: SavedHistoryDisplayItem = {
  row: {
    kind: 'authored',
    id: 'turn-0',
    createdAt: '2026-10-01T00:00:00.000Z',
    question: 'First saved question',
  },
  questionId: 10,
  answerId: 11,
};
let id = 100;
const titleAfterSend = (
  change: Partial<ReturnType<typeof createEmptyConversation>>,
) =>
  prepareConversationRequest(
    { ...createEmptyConversation(1), draft: 'A new question', ...change },
    () => id++,
  )?.change.title;

test('a reopened saved conversation keeps its saved title when a new question is sent', () => {
  expect(
    titleAfterSend({
      title: 'First saved question',
      savedHistoryDisplay: [saved],
    }),
  ).toBe('First saved question');
});

test('a new conversation, or a saved one without a title, takes the first question sent', () => {
  expect(titleAfterSend({})).toBe('A new question');
  expect(
    titleAfterSend({
      title: getRagConversationCopy().newConversation,
      savedHistoryDisplay: [saved],
    }),
  ).toBe('A new question');
});
