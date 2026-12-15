import { act, fireEvent, render } from '@testing-library/react-native';
import { t } from '../../i18n';
import { ConversationScreen } from '../ConversationScreen';
import { createEmptyConversation } from '../conversationEmptySession';
import { prepareConversationRequest } from '../conversationRequestStart';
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

const nextDraft = '  다음 질문 초안  ';
test.each(
  [false, true].flatMap(overview => [
    { overview, explicit: false, draft: '', erased: false },
    { overview, explicit: false, draft: nextDraft, erased: false },
    { overview, explicit: false, draft: question, erased: false },
    { overview, explicit: false, draft: '   ', erased: false },
    { overview, explicit: false, draft: '', erased: true },
    { overview, explicit: true, draft: '', erased: false },
    { overview, explicit: true, draft: nextDraft, erased: false },
    { overview, explicit: true, draft: question, erased: false },
  ]),
)(
  'Retry submits only the failed question, overview=$overview explicit=$explicit erased=$erased draft="$draft"',
  async ({ overview, explicit, draft, erased }) => {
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
      const input = () => view.getByTestId('rag-conversation-input');
      if (explicit) {
        await act(async () => {
          store.sendPrompt(current().id, question, send);
        });
      } else {
        await fireEvent.changeText(input(), question);
        await act(async () => {
          view.getByTestId('rag-conversation-send').props.onComposerPress();
        });
      }
      if (erased) await fireEvent.changeText(input(), nextDraft);
      if (draft || erased) await fireEvent.changeText(input(), draft);
      expect(current().busy).toBe(true);
      if (!draft)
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
      expect(input().props.value).toBe(
        explicit || erased ? draft : draft || question,
      );
      expect(view.getAllByText(failure)).toHaveLength(1);
      expect(failure).toContain('시간이 너무 오래');
      await fireEvent.press(
        view.getByRole('button', { name: t('assistantAppearance.retry') }),
      );
      expect(send).toHaveBeenCalledTimes(2);
      expect(send.mock.calls[1]?.slice(0, 2)).toEqual([question, []]);
      expect(send.mock.calls[1]?.[3]?.inputOrigin).toBe(
        explicit ? 'shortcut' : 'composer',
      );
      expect(current().messages.map(m => m.content)).toEqual([
        question,
        '확인한 답변',
      ]);
      expect(input().props.value).toBe(draft);
      expect(current().draft).toBe(draft);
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
    expect(input().props.value).toBe('다른 질문');
    expect(view.queryByText(failure)).toBeNull();
    expect(
      view.queryByRole('button', { name: t('assistantAppearance.retry') }),
    ).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
  }
});

test('preflight can only consume its own restored draft and the original failed row', () => {
  const failedQuestion = {
    role: 'user',
    content: question,
    id: 1,
    failed: true,
    lookupRetry: { origin: 'composer', restoredDraftRevision: 2 },
  } as const;
  const session = {
    ...createEmptyConversation(1),
    draft: question,
    draftEditRevision: 2,
    messages: [failedQuestion],
  };
  const start = (
    target: typeof session,
    prompt: Parameters<typeof prepareConversationRequest>[2],
  ) => prepareConversationRequest(target, () => 3, prompt);
  expect(start(session, { failedQuestion })?.change.draft).toBe('');
  expect(start(session, question)?.change).not.toHaveProperty('draft');
  for (const draft of [nextDraft, '', question]) {
    const turn = start(
      { ...session, draft, draftEditRevision: 4 },
      { failedQuestion },
    );
    expect(turn?.request.question).toBe(question);
    expect(turn?.change).not.toHaveProperty('draft');
  }
  expect(start({ ...session, messages: [] }, { failedQuestion })).toBeNull();
  expect(start(session, { failedQuestion: { ...failedQuestion } })).toBeNull();
});
