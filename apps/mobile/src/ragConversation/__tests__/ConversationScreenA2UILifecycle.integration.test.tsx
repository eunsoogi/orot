import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import {
  createChatGPTPlanProvider,
  type ChatGPTPlanNativeEvent,
} from '@orot/provider-openai';
import { AccessibilityInfo } from 'react-native';
import { conversationReceiptProvider } from '../../aiFeatures/integration/conversationReceiptProvider';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';
import { ConversationScreen } from '../ConversationScreen';
import type { ConversationScreenProps } from '../ConversationScreenProps';
import { runRagConversationTurn } from '../service';
import { streamedAnswer } from '../testSupport/conversationA2UIStreamFixtures';
import { fixture } from '../testSupport/conversationEnvelopeFixtures';

// React Native's test dimensions do not supply a normal iOS font scale.
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
}));

const historyId = 'rag-conversation-history';
const stackId = 'conversation-a2ui-skeleton';
const rowId = 'conversation-a2ui-skeleton-row';
const assistantId = 'conversation-assistant-steering-sequence';
const includeHidden = { includeHiddenElements: true };
const earlierAnswer = '앞서 보여 준 예시예요.';

beforeEach(() => {
  jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockResolvedValue(true);
});
afterEach(() => jest.restoreAllMocks());

function fixtureSender() {
  const listeners = new Set<(event: ChatGPTPlanNativeEvent) => void>();
  let sequence = 0;
  const startResponse = jest.fn(async () => {});
  const cancelResponse = jest.fn();
  const provider = createChatGPTPlanProvider({
    model: { slug: 'synthetic', displayName: 'Synthetic' },
    issuedClientID: 'fixture',
    requestIDFactory: () => `turn-${++sequence}`,
    bridge: {
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      listModels: async () => [],
      startResponse,
      cancelResponse,
    },
  });
  const { options } = fixture();
  const onSend: ConversationScreenProps['onSend'] = (
    question,
    previousMessages,
    signal,
    observer,
  ) =>
    runRagConversationTurn(
      {
        ...options,
        question,
        previousMessages,
        loadCurrentEvidence: async () => ({
          batch: { items: [], coverage: [], conflicts: [] },
          chunks: [],
        }),
        workflow: {
          ...options.workflow,
          provider: conversationReceiptProvider(
            provider,
            observer?.onProviderReceipt,
          ),
          execution: { ...options.workflow.execution, providerId: provider.id },
        },
      },
      { signal, onTaskStreamEvent: observer?.onTaskStreamEvent },
    );
  return {
    onSend,
    startResponse,
    cancelResponse,
    emit(event: ChatGPTPlanNativeEvent) {
      return act(async () => {
        for (const listener of listeners) listener(event);
      });
    },
  };
}

async function send(question: string) {
  await fireEvent.changeText(
    screen.getByTestId('rag-conversation-input'),
    question,
  );
  await fireEvent.press(screen.getByTestId('rag-conversation-send'));
}

function mountConversation(onSend: ConversationScreenProps['onSend']) {
  return render(
    <NavigationMotionContext.Provider value>
      <ConversationScreen
        onBack={jest.fn()}
        onOpenSource={jest.fn()}
        onSend={onSend}
      />
    </NavigationMotionContext.Provider>,
  );
}

function plainReply(answer: string) {
  return JSON.stringify({
    type: 'result',
    value: { answerKind: 'conversation', answer, a2uiFrames: [] },
    citations: [],
  });
}

test('updates the owning layout in place and excludes stopped or foreign stream frames', async () => {
  const native = fixtureSender();
  const { envelope, firstPart, secondPart } =
    streamedAnswer('object replacement');
  await mountConversation(native.onSend);

  await send('예시 하나를 보여 주세요.');
  await waitFor(() => expect(native.startResponse).toHaveBeenCalledTimes(1));
  await native.emit({
    requestId: 'turn-1',
    type: 'completed',
    text: plainReply(earlierAnswer),
  });
  await screen.findByText(earlierAnswer);
  const timeline = screen.getByTestId(historyId);
  const earlierRow = screen.getByTestId(assistantId);

  // The mounted screen owns the send, pending response, and cancellation;
  // only the provider's native events are supplied by the test.
  await send('과일 두 가지를 보여 주세요.');
  await waitFor(() => expect(native.startResponse).toHaveBeenCalledTimes(2));
  await native.emit({
    requestId: 'turn-2',
    type: 'text_delta',
    text: firstPart,
  });
  await screen.findByTestId(stackId, includeHidden);
  const earlier = within(earlierRow).getByText(earlierAnswer);
  const pendingRow = screen.getAllByTestId(assistantId)[1]!;
  expect(within(pendingRow).getByTestId(stackId, includeHidden)).toBeTruthy();

  await native.emit({
    requestId: 'turn-1',
    type: 'text_delta',
    text: secondPart,
  });
  expect(within(pendingRow).getByTestId(stackId, includeHidden)).toBeTruthy();
  expect(screen.queryByTestId(rowId, includeHidden)).toBeNull();

  await native.emit({
    requestId: 'turn-2',
    type: 'text_delta',
    text: secondPart,
  });
  await screen.findByTestId(rowId, includeHidden);
  expect(screen.getByTestId(historyId) === timeline).toBe(true);
  const [sameEarlierRow, samePendingRow] = screen.getAllByTestId(assistantId);
  expect(sameEarlierRow === earlierRow).toBe(true);
  expect(samePendingRow === pendingRow).toBe(true);
  expect(within(earlierRow).getByText(earlierAnswer) === earlier).toBe(true);
  expect(within(earlierRow).queryByTestId(rowId, includeHidden)).toBeNull();
  expect(within(pendingRow).getByTestId(rowId, includeHidden)).toBeTruthy();
  expect(screen.queryByTestId(stackId, includeHidden)).toBeNull();
  expect(screen.queryByText('사과')).toBeNull();

  await fireEvent.press(screen.getByTestId('rag-conversation-cancel'));
  await waitFor(() => expect(native.cancelResponse).toHaveBeenCalledTimes(1));
  expect(screen.queryByTestId(rowId, includeHidden)).toBeNull();

  await send('다른 예시를 보여 주세요.');
  await waitFor(() => expect(native.startResponse).toHaveBeenCalledTimes(3));
  await native.emit({
    requestId: 'turn-2',
    type: 'text_delta',
    text: firstPart,
  });
  await native.emit({ requestId: 'turn-2', type: 'completed', text: envelope });
  expect(screen.queryByTestId(stackId, includeHidden)).toBeNull();
  expect(screen.queryByText('사과')).toBeNull();
  const nextAnswer = '다음 예시예요.';
  await native.emit({
    requestId: 'turn-3',
    type: 'completed',
    text: plainReply(nextAnswer),
  });
  expect(await screen.findByText(nextAnswer)).toBeTruthy();
  expect(within(earlierRow).getByText(earlierAnswer)).toBeTruthy();
  expect(screen.getByTestId(historyId) === timeline).toBe(true);
  expect(screen.queryByTestId(stackId, includeHidden)).toBeNull();
  expect(screen.queryByTestId(rowId, includeHidden)).toBeNull();
  expect(screen.queryByText('사과')).toBeNull();
});

test('withdraws the same reply’s deleted layout before the response finishes', async () => {
  const native = fixtureSender();
  const { firstPart } = streamedAnswer('object replacement');
  await mountConversation(native.onSend);
  await send('과일 두 가지를 보여 주세요.');
  await waitFor(() => expect(native.startResponse).toHaveBeenCalledTimes(1));
  await native.emit({
    requestId: 'turn-1',
    type: 'text_delta',
    text: firstPart,
  });
  await screen.findByTestId(stackId, includeHidden);
  const timeline = screen.getByTestId(historyId);
  const deletion = JSON.stringify({
    version: '1.0',
    deleteSurface: { surfaceId: 'orot:response:draft' },
  });

  // The comma closes the frame while leaving the response open.
  await native.emit({
    requestId: 'turn-1',
    type: 'text_delta',
    text: deletion + ',',
  });
  await waitFor(() =>
    expect(screen.queryByTestId(stackId, includeHidden)).toBeNull(),
  );
  expect(screen.getByTestId('rag-conversation-cancel')).toBeTruthy();
  expect(screen.getByTestId(historyId) === timeline).toBe(true);
  expect(screen.queryByText('사과')).toBeNull();
  await fireEvent.press(screen.getByTestId('rag-conversation-cancel'));
  await waitFor(() => expect(native.cancelResponse).toHaveBeenCalledTimes(1));
});
