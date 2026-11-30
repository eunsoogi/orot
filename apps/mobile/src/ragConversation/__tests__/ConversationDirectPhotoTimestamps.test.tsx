import { render, screen } from '@testing-library/react-native';
import { ConversationTranscriptMessages } from '../ConversationTranscriptMessages';
import { savedHistoryTranscript } from '../conversationSavedHistoryDisplay';
import { conversationMessageTimestamp } from '../conversationMessageTimestamp';

const submittedAt = '2026-10-01T10:00:00.000Z';
const answerAt = '2026-10-01T10:01:00.000Z';

// The display adapter must carry independently recorded instants, including for
// photo-only prompts; a legacy marker cannot supply an unknown submission time.
test('renders original photo message timestamps and leaves legacy times unknown', async () => {
  jest.useFakeTimers().setSystemTime(new Date('2026-10-03T12:00:00.000Z'));
  const row = {
    kind: 'answer' as const,
    id: 'photo-reply:synthetic',
    createdAt: answerAt,
    question: '',
    answer: 'Synthetic answer',
    directPhoto: true as const,
    delivery: { submittedAt },
    answerCreatedAt: answerAt,
  };
  const messages = savedHistoryTranscript(
    [{ row, questionId: -1, answerId: -2 }],
    [],
  );
  const view = await render(
    <ConversationTranscriptMessages
      messages={messages}
      instructions={undefined}
      replyFocus={undefined}
      onLayout={() => {}}
      messageProps={{ onOpenSource: () => {}, onLinkError: () => {} }}
    />,
  );
  expect(messages[0]).toMatchObject({ role: 'user', photoAttached: true });
  expect(
    screen.getByTestId('conversation-message-receipt').props.accessibilityLabel,
  ).toContain(conversationMessageTimestamp(submittedAt));
  expect(
    screen.getByTestId('conversation-answer-timestamp').props
      .accessibilityLabel,
  ).toBe(conversationMessageTimestamp(answerAt));

  const legacy = {
    kind: row.kind,
    id: row.id,
    createdAt: row.createdAt,
    question: row.question,
    answer: row.answer,
    directPhoto: row.directPhoto,
  };
  await view.rerender(
    <ConversationTranscriptMessages
      messages={savedHistoryTranscript(
        [{ row: legacy, questionId: -1, answerId: -2 }],
        [],
      )}
      instructions={undefined}
      replyFocus={undefined}
      onLayout={() => {}}
      messageProps={{ onOpenSource: () => {}, onLinkError: () => {} }}
    />,
  );
  expect(screen.queryByTestId('conversation-message-receipt')).toBeNull();
  expect(screen.queryByTestId('conversation-answer-timestamp')).toBeNull();
  await view.unmount();
  jest.useRealTimers();
});
