import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, AppState, ScrollView } from 'react-native';
import App from '../App';
import * as sessionOptions from '../src/aiFeatures/integration/conversationSessionOptions';
import type { ConversationHistoryPage } from '../src/ragConversation/conversationHistoryPage';
import { ConversationHistory } from '../src/ragConversation/ConversationHistory';
import { NavigationMotionContext } from '../src/navigation/NavigationMotionContext';
import { setup } from '../src/ragConversation/testSupport/continuousSessionFixture';
import * as readingPosition from '../src/ragConversation/openConversationReadingPosition';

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

test.each(['current', 'unavailable'] as const)(
  'read-only History honors a finished drag while the saved reading position is pending (%s lease)',
  async lease => {
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const fixture = await setup();
    const session = jest
      .spyOn(sessionOptions, 'createConversationSessionOptions')
      .mockReturnValue({
        ...fixture.options,
        restoreSessionPage: async () => ({
          turns: [
            {
              question: 'Synthetic question before hydration',
              answer: 'Synthetic reply before hydration',
              toolMessageId: 'retained-turn',
              citations: [],
            },
          ],
          taskCards: [],
          nextCursor: null,
        }),
      });
    type Storage = Awaited<
      ReturnType<typeof readingPosition.openConversationReadingPosition>
    >;
    const pending =
      Promise.withResolvers<Awaited<ReturnType<Storage['read']>>>();
    const read = jest.fn(() => pending.promise);
    const write = jest.fn();
    const open = jest
      .spyOn(readingPosition, 'openConversationReadingPosition')
      .mockResolvedValue({ read, write });
    const scroll = jest.spyOn(ScrollView.prototype, 'scrollTo');
    const bottom = jest.spyOn(ScrollView.prototype, 'scrollToEnd');
    const app = await render(<App />);
    try {
      await fireEvent.press(
        screen.getByTestId('conversation-composer-history'),
      );
      expect(
        await screen.findByText('Synthetic reply before hydration'),
      ).toBeVisible();
      expect(read).toHaveBeenCalledTimes(1);
      const history = screen.getByTestId('rag-conversation-history');
      const tail = screen.getByTestId('rag-conversation-message-end');
      const [question, answer] = screen.getAllByTestId(
        /^conversation-reading-row-/,
      );
      const rowFrame = (y: number, height: number) => ({
        nativeEvent: { layout: { y, height } },
      });
      await fireEvent(history, 'layout', rowFrame(0, 320));
      await fireEvent(
        screen.getByTestId('conversation-message-container'),
        'layout',
        rowFrame(10, 760),
      );
      await fireEvent(question!, 'layout', rowFrame(40, 180));
      await fireEvent(answer!, 'layout', rowFrame(220, 540));
      await fireEvent(tail, 'layout', rowFrame(760, 0));
      await fireEvent(history, 'contentSizeChange', 380, 760);

      await fireEvent(history, 'scrollBeginDrag');
      await fireEvent.scroll(history, {
        nativeEvent: {
          contentOffset: { x: 0, y: 260 },
          contentSize: { width: 380, height: 760 },
          layoutMeasurement: { width: 380, height: 320 },
        },
      });
      await fireEvent(history, 'scrollEndDrag');
      expect(write).not.toHaveBeenCalled();

      // A rich row above the new position reflows before the protected read finishes.
      await fireEvent(question!, 'layout', rowFrame(40, 430));
      await fireEvent(answer!, 'layout', rowFrame(470, 540));
      await fireEvent(tail, 'layout', rowFrame(1010, 0));
      await fireEvent(history, 'contentSizeChange', 380, 1010);
      await act(() => {
        if (lease === 'unavailable') pending.resolve(null);
        else
          pending.resolve({
            version: 4,
            position: {
              turnId: 'retained-turn',
              role: 'user',
              offset: 8,
              bottom: false,
            },
          });
      });

      expect(scroll).not.toHaveBeenCalled();
      expect(bottom).not.toHaveBeenCalled();
      expect(screen.getByTestId('rag-conversation-history')).toBe(history);
      if (lease === 'current') {
        expect(write).toHaveBeenCalledTimes(1);
        expect(write).toHaveBeenCalledWith(
          'session-1',
          4,
          {
            turnId: 'retained-turn',
            role: 'assistant',
            offset: 30,
            bottom: false,
          },
          expect.any(Function),
        );
      } else expect(write).not.toHaveBeenCalled();
    } finally {
      await app.unmount();
      scroll.mockRestore();
      bottom.mockRestore();
      open.mockRestore();
      session.mockRestore();
      fixture.close();
      AppState.currentState = phase;
    }
  },
);
