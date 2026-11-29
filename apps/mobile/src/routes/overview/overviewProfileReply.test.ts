import type { DisplayMessage } from '../../ragConversation/conversationDisplayMessage';
import { overviewProfileReply } from './overviewProfileReply';

const assistant: DisplayMessage = {
  id: 3,
  role: 'assistant',
  content: 'A final response',
  initialResponse: { callId: 'current-opening', text: 'An opening response' },
};

test('selects the reviewed opening while active, then the final body of the same turn', () => {
  expect(
    overviewProfileReply(
      [],
      { initialResponse: assistant.initialResponse },
      true,
    ),
  ).toEqual({ kind: 'opening', text: 'An opening response' });
  expect(overviewProfileReply([assistant], undefined, true)).toEqual({
    kind: 'final',
    text: 'A final response',
  });
});

test('does not backtrack to historical, withdrawn or system-only acknowledgments', () => {
  for (const last of [
    { ...assistant, id: 4, restoredHistory: true } as const,
    { ...assistant, id: 4, historyUnavailable: true } as const,
    { ...assistant, id: 4, role: 'user' } as const,
  ])
    expect(
      overviewProfileReply([assistant, last], undefined, true),
    ).toBeUndefined();
  expect(overviewProfileReply([assistant], undefined, false)).toBeUndefined();
  expect(
    overviewProfileReply(
      [assistant],
      {
        initialResponse: {
          callId: 'receipt',
          text: 'Local acknowledgment',
          source: 'receipt',
        },
      },
      true,
    ),
  ).toBeUndefined();
});

test('does not duplicate the editable visit artifact prose in the profile', () => {
  const visit = { ...assistant, visitQuestions: {} } as DisplayMessage;
  expect(overviewProfileReply([visit], undefined, true)?.text).not.toBe(
    visit.content,
  );
});
