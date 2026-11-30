import { act, render, screen } from '@testing-library/react-native';
import { ConversationTranscriptMessages } from '../ConversationTranscriptMessages';
import { conversationMessageTimestamp } from '../conversationMessageTimestamp';

test('one transcript clock updates both message roles at the 24-hour boundary', async () => {
  jest.useFakeTimers();
  const intervals = jest.spyOn(globalThis, 'setInterval');
  const cancellations = jest.spyOn(globalThis, 'clearInterval');
  const timestamp = '2026-11-29T10:00:00.000Z';
  const start = Date.parse('2026-11-30T09:59:30.000Z');
  jest.setSystemTime(start);
  const view = await render(
    <ConversationTranscriptMessages
      messages={[
        {
          id: 1,
          role: 'user',
          content: 'question',
          delivery: { submittedAt: timestamp },
        },
        {
          id: 2,
          role: 'assistant',
          content: 'answer',
          answerCreatedAt: timestamp,
        },
      ]}
      instructions={undefined}
      replyFocus={undefined}
      onLayout={() => {}}
      messageProps={{ onOpenSource: () => {}, onLinkError: () => {} }}
    />,
  );
  const answer = () =>
    screen.getByTestId('conversation-answer-timestamp').props
      .accessibilityLabel;
  const user = () =>
    screen.getByTestId('conversation-message-receipt').props.accessibilityLabel;
  expect(answer()).toBe(conversationMessageTimestamp(timestamp, start));
  expect(user()).toContain(conversationMessageTimestamp(timestamp, start));
  await act(() => jest.advanceTimersByTime(60_000));
  const later = start + 60_000;
  expect(answer()).toBe(conversationMessageTimestamp(timestamp, later));
  expect(user()).toContain(conversationMessageTimestamp(timestamp, later));
  expect(conversationMessageTimestamp(timestamp, start)).not.toBe(
    conversationMessageTimestamp(timestamp, later),
  );
  const clockIndex = intervals.mock.calls.findIndex(
    ([, delay]) => delay === 60_000,
  );
  expect(clockIndex).toBeGreaterThanOrEqual(0);
  const clock = intervals.mock.results[clockIndex]!.value;
  await view.unmount();
  expect(cancellations).toHaveBeenCalledWith(clock);
  intervals.mockRestore();
  cancellations.mockRestore();
  jest.useRealTimers();
});
