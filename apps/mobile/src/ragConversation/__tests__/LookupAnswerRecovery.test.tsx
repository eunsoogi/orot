import { act, fireEvent, render } from '@testing-library/react-native';
import { t } from '../../i18n';
import { ConversationScreen } from '../ConversationScreen';
import {
  ConversationSessionsProvider,
  useConversationSessions,
} from '../ConversationSessionsContext';
import type { ConversationSessions } from '../conversationSessionTypes';
import type { ConversationScreenProps } from '../ConversationScreenProps';
import { getRagConversationFailureCopy } from '../copy';
import type { RagConversationOutcome } from '../outcome';

const question = '지난 2주 수면 기록을 알려 주세요.';
const failure = getRagConversationFailureCopy('provider_answer_stalled');

test.each([false, true])(
  'a stalled reply leaves only the question and a usable Retry, overview=%s',
  async overview => {
    let store!: ConversationSessions;
    let settle!: (value: RagConversationOutcome) => void;
    const send = jest
      .fn<
        ReturnType<ConversationScreenProps['onSend']>,
        Parameters<ConversationScreenProps['onSend']>
      >()
      .mockImplementationOnce(
        async (_question, _history, _signal, observer) => {
          observer?.onTaskStreamEvent?.({
            type: 'initial_response',
            callId: 'safe-opening',
            text: '확인하고 있어요.',
          });
          observer?.onProgress?.({
            type: 'model_started',
            phase: 'revised_response',
          });
          return new Promise<RagConversationOutcome>(resolve => {
            settle = resolve;
          });
        },
      )
      .mockResolvedValueOnce({
        status: 'answer',
        answer: '확인한 답변',
        citations: [],
      });
    function Entry() {
      store = useConversationSessions();
      return (
        <ConversationScreen
          onBack={jest.fn()}
          onOpenSource={jest.fn()}
          onSend={send}
          overviewContent={overview ? <></> : undefined}
        />
      );
    }
    const view = await render(
      <ConversationSessionsProvider>
        <Entry />
      </ConversationSessionsProvider>,
    );
    const current = () =>
      store
        .getSnapshot()
        .sessions.find(s => s.id === store.getSnapshot().activeId)!;
    try {
      await fireEvent.changeText(
        view.getByTestId('rag-conversation-input'),
        question,
      );
      await act(async () => {
        view.getByTestId('rag-conversation-send').props.onComposerPress();
      });
      expect(current().busy).toBe(true);
      expect(view.getByTestId('rag-conversation-cancel')).toBeTruthy();
      await act(async () => {
        settle({ status: 'failure', kind: 'provider_answer_stalled' });
      });
      expect(current().pendingMessage).toBeNull();
      expect(current().messages).toEqual([
        expect.objectContaining({
          role: 'user',
          content: question,
          failed: true,
        }),
      ]);
      expect(view.getByTestId('rag-conversation-input').props.value).toBe(
        question,
      );
      expect(view.getAllByText(failure)).toHaveLength(1);
      expect(failure).toContain('시간이 너무 오래');
      await fireEvent.press(
        view.getByRole('button', { name: t('assistantAppearance.retry') }),
      );
      expect(send).toHaveBeenCalledTimes(2);
      expect(send.mock.calls[1]?.slice(0, 2)).toEqual([question, []]);
      expect(current().messages.map(m => m.content)).toEqual([
        question,
        '확인한 답변',
      ]);
      expect(view.queryByText(failure)).toBeNull();
    } finally {
      await view.unmount();
    }
  },
);

test('an edit dismisses Retry instead of submitting a different question', async () => {
  const send = jest.fn(
    async () =>
      ({ status: 'failure', kind: 'provider_answer_stalled' }) as const,
  );
  const view = await render(
    <ConversationSessionsProvider>
      <ConversationScreen
        onSend={send}
        onOpenSource={jest.fn()}
        onBack={jest.fn()}
      />
    </ConversationSessionsProvider>,
  );
  try {
    const input = () => view.getByTestId('rag-conversation-input');
    await fireEvent.changeText(input(), question);
    await act(async () => {
      view.getByTestId('rag-conversation-send').props.onComposerPress();
    });
    expect(view.getByText(failure)).toBeTruthy();
    await fireEvent.changeText(input(), '다른 질문');
    expect(view.queryByText(failure)).toBeNull();
    expect(
      view.queryByRole('button', { name: t('assistantAppearance.retry') }),
    ).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
  }
});
