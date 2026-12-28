import { fireEvent, render, screen } from '@testing-library/react-native';
import { savedHistoryTranscript } from '../conversationSavedHistoryDisplay';
import { joinedHistoryTranscript } from '../joinedHistoryTranscript';
import { ConversationTranscriptMessages } from '../ConversationTranscriptMessages';
import { ConversationDeletionContext } from '../ConversationDeletionContext';
import { conversationDeletionCopy as copy } from '../../i18n/conversationDeletionKo';

const t0 = '2026-10-05T00:00:00.000Z';
const tLater = '2026-10-05T00:00:07.000Z';

test('restored savedHistoryTranscript rows render delete controls and joinedHistoryTranscript session-start targets exact earlier session', async () => {
  const onDeleteAnswer = jest.fn();
  const onRequestDeleteSession = jest.fn();
  const restored = savedHistoryTranscript(
    [
      {
        questionId: -1,
        answerId: -2,
        row: {
          kind: 'answer',
          id: 'restored-1',
          createdAt: t0,
          answerCreatedAt: tLater,
          question: '복원 질문',
          answer: '복원 답변',
        },
      },
      {
        questionId: -3,
        answerId: -4,
        row: {
          kind: 'answer',
          id: 'photo-reply:' + 'c'.repeat(32),
          createdAt: t0,
          question: '사진 설명',
          answer: '사진 답변',
          directPhoto: true,
        },
      },
    ],
    [],
  );

  const joined = joinedHistoryTranscript(
    [
      {
        markId: -10,
        questionId: -11,
        answerId: -12,
        entry: {
          kind: 'turn',
          earlier: true,
          begins: 'session',
          conversation: { id: 'sess-old-1', version: 0 },
          row: {
            kind: 'answer',
            id: 'old-1',
            createdAt: t0,
            question: 'Q1',
            answer: 'A1',
          },
        },
      },
      {
        markId: -20,
        questionId: -21,
        answerId: -22,
        entry: {
          kind: 'turn',
          earlier: true,
          begins: 'session',
          conversation: { id: 'sess-old-2', version: 0 },
          row: {
            kind: 'answer',
            id: 'old-2',
            createdAt: tLater,
            question: 'Q2',
            answer: 'A2',
          },
        },
      },
    ],
    [],
  );

  await render(
    <ConversationDeletionContext.Provider
      value={{ onDeleteAnswer, onRequestDeleteSession }}
    >
      <ConversationTranscriptMessages
        messages={[...restored, ...joined]}
        instructions={[]}
        replyFocus={undefined}
        onLayout={() => {}}
        messageProps={{
          toolSourceSessionId: 'sess-current-3',
          onOpenSource: () => {},
          onLinkError: () => {},
        }}
      />
    </ConversationDeletionContext.Provider>,
  );

  expect(
    screen.getAllByLabelText(copy.answerAction).length,
  ).toBeGreaterThanOrEqual(4);
  await fireEvent.press(
    screen.getByTestId('conversation-answer-delete-restored-1'),
  );
  expect(onDeleteAnswer).toHaveBeenCalledWith(
    expect.objectContaining({
      id: 'restored-1',
      sessionId: 'sess-current-3',
      createdAt: t0,
    }),
  );

  await fireEvent.press(
    screen.getByTestId('conversation-session-start-delete-sess-old-2'),
  );
  expect(onRequestDeleteSession).toHaveBeenCalledWith('sess-old-2');
});
