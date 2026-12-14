import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, AppState } from 'react-native';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';
import { ConversationTranscriptMessages } from '../ConversationTranscriptMessages';
import { conversationA2UICatalog } from '../conversationA2UI';
import { storeConversationA2UILayout } from '../conversationA2UIArchive';
import {
  ConversationA2UILocalDraftOwner,
  useConversationA2UILocalDraftOwner,
} from '../conversationA2UILocalDraftOwner';
import { scopedA2UIConversationAction } from '../conversationA2UIScopedAction';
import { createConversationSessions } from '../conversationSessions';
import { restoreConversationTask } from '../conversationTaskVersions';
import {
  runRagConversationTurn,
  type RagConversationOutcome,
} from '../service';
import { ragConversationTask } from '../task';
import { frame } from '../testSupport/a2uiLocalFormFixtures';
import { fixture, response } from '../testSupport/conversationEnvelopeFixtures';
import { useConversationPresentationSnapshot } from '../useConversationPresentationSnapshot';

const actionLabel = '아침 루틴 자세히 보기';
const introLine = '가벼운 스트레칭부터 시작해 볼까요?';
const firstAnswer = `${introLine}\n\n${actionLabel}`;
const followUpAnswer = '어깨를 천천히 돌리고 물을 한 잔 마셔요.';

function scopedActionProposal(
  actionName = scopedA2UIConversationAction,
  label = actionLabel,
  context: Record<string, unknown> = {},
  answer = `${introLine}\n\n${label}`,
) {
  return {
    answerKind: 'conversation',
    answer,
    a2uiFrames: [
      frame('createSurface', {
        catalogId: conversationA2UICatalog,
        components: [
          { id: 'root', component: 'Column', children: ['intro', 'action'] },
          { id: 'intro', component: 'Text', text: introLine },
          {
            id: 'action',
            component: 'Button',
            child: 'actionLabel',
            action: { event: { name: actionName, context } },
          },
          { id: 'actionLabel', component: 'Text', text: label },
        ],
      }),
    ],
  };
}

const input = {
  request: '아침 루틴을 추천해줘',
  context: [],
  evidence: { items: [], coverage: [], conflicts: [] },
} as Parameters<typeof ragConversationTask.validateResult>[1];

test('v72 preserves its historic fallback for scoped conversation actions', () => {
  const historical = restoreConversationTask({
    taskType: ragConversationTask.taskType,
    taskVersion: '72',
  });
  expect(historical?.validateResult(scopedActionProposal(), input)).toEqual({
    status: 'valid',
    value: { answerKind: 'conversation', answer: firstAnswer },
  });
});

test.each([
  scopedActionProposal('open_url'),
  scopedActionProposal(scopedA2UIConversationAction, 'https://example.com'),
  scopedActionProposal(scopedA2UIConversationAction, '루틴\u202E보기'),
  scopedActionProposal(scopedA2UIConversationAction, actionLabel, {
    extra: 'value',
  }),
  scopedActionProposal(
    scopedA2UIConversationAction,
    actionLabel,
    {},
    introLine,
  ),
])(
  'falls back to plain prose when scoped action metadata or prose is invalid',
  value => {
    expect(ragConversationTask.validateResult(value, input)).toEqual({
      status: 'valid',
      value: { answerKind: 'conversation', answer: value.answer },
    });
  },
);

test('v73 refuses to archive interactive scoped action surfaces', () => {
  const validated = ragConversationTask.validateResult(
    scopedActionProposal(),
    input,
  );
  expect(validated.status).toBe('valid');
  if (validated.status !== 'valid') return;
  expect(validated.value.a2uiPresentation).toBeDefined();
  expect(
    storeConversationA2UILayout(
      validated.value.a2uiPresentation!,
      validated.value.answer,
    ),
  ).toBeUndefined();
});

test('tapping a validated scoped action dispatches once through the owning session and isolates stale/switched sessions', async () => {
  const oldState = AppState.currentState;
  AppState.currentState = 'active';
  const motion = jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockResolvedValue(false);
  try {
    const model = fixture();
    const store = createConversationSessions();
    const firstSessionId = store.getSnapshot().activeId;
    const sentPrompts: string[] = [];
    let resolveFollowUp:
      ((outcome: RagConversationOutcome) => void) | undefined;
    const emptyEvidence = async () => ({
      batch: { items: [], coverage: [], conflicts: [] },
      chunks: [],
    });

    const onSend = jest.fn(
      async (question: string, previousMessages, signal) => {
        sentPrompts.push(question);
        if (sentPrompts.length === 1) {
          model.generate.mockReset().mockResolvedValueOnce(
            response({
              type: 'result',
              value: scopedActionProposal(),
              citations: [],
            }),
          );
          return runRagConversationTurn(
            {
              ...model.options,
              question,
              previousMessages,
              loadCurrentEvidence: emptyEvidence,
            },
            { signal },
          );
        }
        return new Promise<RagConversationOutcome>(resolve => {
          resolveFollowUp = resolve;
        });
      },
    );

    function Harness() {
      const snapshot = useConversationPresentationSnapshot(store);
      const session = snapshot.sessions.find(
        item => item.id === snapshot.activeId,
      )!;
      const owner = useConversationA2UILocalDraftOwner(
        store,
        session.id,
        [() => true, () => true],
        onSend,
      );
      return (
        <NavigationMotionContext.Provider value>
          <ConversationA2UILocalDraftOwner.Provider value={owner}>
            <ConversationTranscriptMessages
              messages={session.messages}
              instructions={undefined}
              replyFocus={undefined}
              onLayout={jest.fn()}
              messageProps={{ onOpenSource: jest.fn(), onLinkError: jest.fn() }}
            />
          </ConversationA2UILocalDraftOwner.Provider>
        </NavigationMotionContext.Provider>
      );
    }

    await render(<Harness />);
    await act(async () => {
      await store.sendPrompt(firstSessionId, '아침 루틴을 추천해줘', onSend);
    });

    const button = screen.getByRole('button', { name: actionLabel });
    // Tapping twice must consume the one-use receipt once and dispatch only once.
    await fireEvent.press(button);
    await fireEvent.press(button);
    expect(sentPrompts).toEqual(['아침 루틴을 추천해줘', actionLabel]);
    expect(screen.queryByRole('button', { name: actionLabel })).toBeNull();

    // Resolve the owned follow-up turn and verify the resulting A2UI reply renders.
    model.generate.mockReset().mockResolvedValueOnce(
      response({
        type: 'result',
        value: {
          answerKind: 'conversation',
          answer: followUpAnswer,
          a2uiFrames: [
            frame('createSurface', {
              catalogId: conversationA2UICatalog,
              components: [
                { id: 'root', component: 'Column', children: ['body'] },
                { id: 'body', component: 'Text', text: followUpAnswer },
              ],
            }),
          ],
        },
        citations: [],
      }),
    );
    const followUpOutcome = await runRagConversationTurn({
      ...model.options,
      question: actionLabel,
      previousMessages: [],
      loadCurrentEvidence: emptyEvidence,
    });
    await act(async () => {
      resolveFollowUp?.(followUpOutcome);
    });
    expect(screen.getByText(followUpAnswer)).toBeTruthy();

    // Switching sessions hides the previous surface and isolates the new session.
    await act(async () => {
      store.create();
    });
    expect(screen.queryByRole('button', { name: actionLabel })).toBeNull();
    expect(screen.queryByText(followUpAnswer)).toBeNull();
  } finally {
    motion.mockRestore();
    AppState.currentState = oldState;
  }
});
