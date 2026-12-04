import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { AccessibilityInfo, Dimensions, StyleSheet } from 'react-native';
import { ConversationScreen } from '../ConversationScreen';
import type { RagConversationOutcome } from '../service';

const originalWindow = Dimensions.get('window');
const reference = {
  sourceKind: 'personal_record' as const,
  sourceId: 'record-1',
  sourceRevision: '1',
  evidenceId: 'evidence-1',
  evidenceRevision: '1',
  locator: { kind: 'structured_record', recordId: 'record-1' },
  effectiveTime: null,
  reviewState: 'reviewed' as const,
};

beforeEach(() =>
  Dimensions.set({
    window: { ...originalWindow, width: 390, height: 844, fontScale: 1 },
  }),
);
afterEach(() => Dimensions.set({ window: originalWindow }));

function panelAxis(): string | undefined {
  return StyleSheet.flatten(
    screen.getByTestId('conversation-workspace').props.style,
  )?.flexDirection;
}

beforeEach(() => {
  jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockResolvedValue(true);
});
afterEach(() => jest.restoreAllMocks());

test('keeps the request, draft, and exact citations through adaptive reflow', async () => {
  let finish!: (outcome: RagConversationOutcome) => void;
  let requestSignal: AbortSignal | undefined;
  const onSend = jest.fn<
    ReturnType<React.ComponentProps<typeof ConversationScreen>['onSend']>,
    Parameters<React.ComponentProps<typeof ConversationScreen>['onSend']>
  >();
  onSend.mockImplementation((_question, _history, signal, observer) => {
    requestSignal = signal;
    observer?.onProviderReceipt?.('response_started');
    return new Promise(resolve => {
      finish = resolve;
    });
  });
  const onOpenSource = jest.fn();

  await render(
    <ConversationScreen
      navigationRouteKey="conversation-follow-up"
      onBack={jest.fn()}
      onOpenSource={onOpenSource}
      onSend={onSend}
    />,
  );

  expect(panelAxis()).toBe('column');
  expect(screen.getByTestId('conversation-transcript-pane')).toHaveStyle({
    flex: 1,
  });
  await fireEvent.changeText(
    screen.getByTestId('rag-conversation-input'),
    '첫 질문',
  );
  await fireEvent.press(screen.getByTestId('rag-conversation-send'));
  await fireEvent.changeText(
    screen.getByTestId('rag-conversation-input'),
    '다음 질문 초안',
  );
  expect(
    screen.getByTestId('rag-conversation-activity-bubble', {
      includeHiddenElements: true,
    }),
  ).toBeTruthy();

  await act(async () => {
    Dimensions.set({
      window: { ...originalWindow, width: 1400, height: 900, fontScale: 1 },
    });
  });
  await waitFor(() => expect(panelAxis()).toBe('column'));
  expect(screen.getByTestId('rag-conversation-input').props.value).toBe(
    '다음 질문 초안',
  );
  expect(requestSignal?.aborted).toBe(false);
  expect(onSend).toHaveBeenCalledTimes(1);

  await act(async () => {
    Dimensions.set({
      window: { ...originalWindow, width: 320, height: 720, fontScale: 1.2 },
    });
  });
  await waitFor(() => expect(panelAxis()).toBe('column'));
  expect(screen.getByTestId('rag-conversation-input').props.value).toBe(
    '다음 질문 초안',
  );
  expect(
    screen.getByTestId('rag-conversation-activity-bubble', {
      includeHiddenElements: true,
    }),
  ).toBeTruthy();
  expect(requestSignal?.aborted).toBe(false);
  expect(onSend).toHaveBeenCalledTimes(1);

  await act(async () => {
    finish({
      status: 'answer',
      answer: '저장된 기록에서 확인한 답변이에요.',
      citations: [reference],
    });
  });
  expect(
    await screen.findByText('저장된 기록에서 확인한 답변이에요.'),
  ).toBeTruthy();

  expect(screen.queryByTestId('rag-conversation-evidence-panel')).toBeNull();
  const inlineSource = within(
    screen.getByTestId('rag-conversation-history'),
  ).getByLabelText(/원문 근거 열기/);
  await fireEvent.press(inlineSource);
  expect(
    within(screen.getByTestId('rag-conversation-history')).getByLabelText(
      /원문 근거 열기/,
    ),
  ).toBeTruthy();
  expect(onOpenSource).toHaveBeenCalledTimes(1);
  expect(onOpenSource).toHaveBeenCalledWith(reference);
  expect(screen.getByTestId('rag-conversation-input').props.value).toBe(
    '다음 질문 초안',
  );
  expect(onSend.mock.calls[0]?.[1]).toEqual([]);
});
