import { fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, AppState, ScrollView } from 'react-native';
import App from '../App';
import * as sessionOptions from '../src/aiFeatures/integration/conversationSessionOptions';
import type { ConversationHistoryPage } from '../src/ragConversation/conversationHistoryPage';
import { ConversationHistory } from '../src/ragConversation/ConversationHistory';
import { NavigationMotionContext } from '../src/navigation/NavigationMotionContext';
import { setup } from '../src/ragConversation/testSupport/continuousSessionFixture';

jest.mock('../src/backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

beforeEach(() => {
  jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockResolvedValue(true);
});

afterEach(() => {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockRestore();
});

test('read-only History does not jump as retained bubbles gain layout', async () => {
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  const fixture = await setup();
  const restore = jest.fn(async (): Promise<ConversationHistoryPage> => ({
    turns: [
      {
        question: 'Synthetic retained question for layout',
        answer: 'Synthetic retained reply for layout',
        citations: [],
      },
    ],
    taskCards: [],
    nextCursor: null,
  }));
  const session = jest
    .spyOn(sessionOptions, 'createConversationSessionOptions')
    .mockReturnValue({ ...fixture.options, restoreSessionPage: restore });
  const scroll = jest.spyOn(ScrollView.prototype, 'scrollTo');
  const bottom = jest.spyOn(ScrollView.prototype, 'scrollToEnd');
  const app = await render(<App />);
  try {
    await fireEvent.press(screen.getByTestId('conversation-composer-history'));
    expect(
      await screen.findByText('Synthetic retained reply for layout'),
    ).toBeVisible();
    const history = screen.getByTestId('rag-conversation-history');
    const tail = screen.getByTestId('rag-conversation-message-end');
    await fireEvent(history, 'layout', {
      nativeEvent: { layout: { height: 320 } },
    });
    await fireEvent(tail, 'layout', { nativeEvent: { layout: { y: 760 } } });
    await fireEvent(history, 'contentSizeChange', 380, 760);
    expect(scroll.mock.calls.length + bottom.mock.calls.length).toBe(1);

    scroll.mockClear();
    bottom.mockClear();
    await fireEvent(tail, 'layout', { nativeEvent: { layout: { y: 1010 } } });
    await fireEvent(history, 'contentSizeChange', 380, 1010);
    await fireEvent(tail, 'layout', { nativeEvent: { layout: { y: 1110 } } });
    await fireEvent(history, 'contentSizeChange', 380, 1110);
    expect(scroll).not.toHaveBeenCalled();
    expect(bottom).not.toHaveBeenCalled();
  } finally {
    await app.unmount();
    scroll.mockRestore();
    bottom.mockRestore();
    session.mockRestore();
    fixture.close();
    AppState.currentState = phase;
  }
});

test('passive transcript preserves deliberate Latest without following later bubble layout', async () => {
  const scroll = jest.spyOn(ScrollView.prototype, 'scrollTo');
  const bottom = jest.spyOn(ScrollView.prototype, 'scrollToEnd');
  try {
    await render(
      <NavigationMotionContext.Provider value>
        <ConversationHistory
          latestPlacement="initial-only"
          messages={[{ id: 1, role: 'assistant', content: 'Saved reply' }]}
          pendingMessage={null}
          error=""
          onOpenSource={jest.fn()}
          onLinkError={jest.fn()}
        />
      </NavigationMotionContext.Provider>,
    );
    const history = screen.getByTestId('rag-conversation-history');
    await fireEvent.scroll(history, {
      nativeEvent: {
        contentOffset: { x: 0, y: 140 },
        contentSize: { width: 380, height: 1110 },
        layoutMeasurement: { width: 380, height: 320 },
      },
    });
    const latest = await screen.findByTestId('conversation-jump-latest');
    await fireEvent.press(latest);
    expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ y: 790 }));

    scroll.mockClear();
    await fireEvent(history, 'contentSizeChange', 380, 1270);
    expect(scroll).not.toHaveBeenCalled();
    expect(bottom).not.toHaveBeenCalled();
  } finally {
    scroll.mockRestore();
    bottom.mockRestore();
  }
});
