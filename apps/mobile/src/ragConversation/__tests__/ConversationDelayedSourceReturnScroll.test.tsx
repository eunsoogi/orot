import '../../../test-support/mocks/conversationExecution';
import { createDailyReportIdentity } from '@orot/domain';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import {
  AccessibilityInfo,
  AppState,
  Platform,
  ScrollView,
} from 'react-native';
import { DailyReportSourceResolverContext } from '../../aiFeatures/integration/DailyReportSourceLinks';
import { DailyReportSourceSheetScopeProvider } from '../../aiFeatures/integration/DailyReportSourceSheetScope';
import { reference } from '../../diseaseHypotheses/testSupport/taskTestSupport';
import { createNavigationController } from '../../navigation/navigationController';
import { ConversationHistory } from '../ConversationHistory';
import { conversationExecutionNative } from '../conversationExecutionNative';
import { openConversationReadingPosition } from '../openConversationReadingPosition';
import { trackJumpLatestMotion } from '../testSupport/jumpLatestMotion';

jest.mock('../openConversationReadingPosition');

// The native glass control has no button view in the host renderer.
jest.mock('../../layout/GlassIconButton', () => {
  const { Pressable } = require('react-native');
  return { GlassIconButton: (props: object) => <Pressable {...props} /> };
});

const identity = createDailyReportIdentity('2035-02-01', 'UTC');
const messages = [
  { id: 1, role: 'user' as const, content: 'Synthetic prior question' },
  {
    id: 2,
    role: 'assistant' as const,
    content: 'Synthetic saved report',
    dailyReport: { identity, runId: 'synthetic-report', revision: 1 },
    toolMessageId: 'synthetic-earlier-answer',
  },
  { id: 3, role: 'user' as const, content: 'Synthetic latest question' },
  { id: 4, role: 'assistant' as const, content: 'Synthetic latest answer' },
];

test.each([
  { gesture: 'drag', geometry: 'same size' },
  { gesture: 'drag', geometry: 'remeasured' },
  { gesture: 'momentum', geometry: 'same size' },
  { gesture: 'momentum', geometry: 'remeasured' },
  { gesture: 'status-bar scroll to top', geometry: 'same size' },
] as const)(
  'a delayed source dismissal cannot replace the final $gesture position ($geometry)',
  async ({ gesture, geometry }) => {
    const priorPhase = AppState.currentState;
    const priorPlatform = Platform.OS;
    AppState.currentState = 'active';
    Platform.OS = 'ios';
    jest.useFakeTimers();
    trackJumpLatestMotion(true);
    jest
      .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
      .mockResolvedValue(false);
    jest.mocked(conversationExecutionNative).mockReturnValue({
      bridgeAvailable: true,
      currentPhase: () => 'active',
      begin: async () => false,
      isActive: async () => false,
      protectedDataAvailable: async () => true,
      end: () => {},
      subscribe: () => () => {},
    });
    const write = jest.fn();
    jest.mocked(openConversationReadingPosition).mockResolvedValue({
      read: jest.fn(async () => ({ version: 0, position: null })),
      write,
    });
    const showDetail = jest.fn();
    const resolve = jest.fn().mockResolvedValue({
      status: 'current',
      sources: [reference],
      presentation: { statistics: [], directSources: [0], otherSources: [] },
    });
    const navigate = createNavigationController('conversation');
    const routeKey = navigate.getSnapshot().currentRoute.key;
    const current = () => navigate.getSnapshot().currentRoute.key === routeKey;
    const owner = Object.assign(current, {
      route: { isCurrent: current, subscribe: navigate.subscribe },
    });
    const follow = jest.spyOn(ScrollView.prototype, 'scrollToEnd');
    const move = jest.spyOn(ScrollView.prototype, 'scrollTo');
    const view = await render(
      <DailyReportSourceSheetScopeProvider owner={owner}>
        <DailyReportSourceResolverContext.Provider value={resolve}>
          <ConversationHistory
            messages={messages}
            onOpenSource={showDetail}
            onLinkError={jest.fn()}
            sessionId={4}
            toolSourceSessionId="synthetic-session"
            error=""
            pendingMessage={null}
          />
        </DailyReportSourceResolverContext.Provider>
      </DailyReportSourceSheetScopeProvider>,
    );
    try {
      const history = screen.getByTestId('rag-conversation-history');
      const position = (y: number, height = 400, contentHeight = 1000) => ({
        nativeEvent: {
          contentOffset: { x: 0, y },
          contentSize: { width: 300, height: contentHeight },
          layoutMeasurement: { width: 300, height },
        },
      });
      await fireEvent(history, 'layout', {
        nativeEvent: { layout: { height: 400 } },
      });
      await fireEvent(
        screen.getByTestId('conversation-message-container'),
        'layout',
        {
          nativeEvent: { layout: { y: 20 } },
        },
      );
      const row = screen.getByTestId('conversation-reading-row-1');
      await fireEvent(row, 'layout', {
        nativeEvent: { layout: { y: 100, height: 100 } },
      });
      const scrollToTop = gesture === 'status-bar scroll to top';
      if (!scrollToTop)
        await fireEvent(history, 'scrollBeginDrag', position(156));
      await fireEvent.scroll(history, position(156));
      if (!scrollToTop) {
        await fireEvent(history, 'scrollEndDrag', position(156));
        await waitFor(() =>
          expect(write.mock.calls.at(-1)?.[2]).toMatchObject({
            offset: 36,
            bottom: false,
          }),
        );
      }

      await fireEvent.press(
        screen.getByTestId('rag-conversation-message-2-report-sources'),
      );
      const sheet = await screen.findByTestId(
        'conversation-daily-report-source-sheet',
      );
      await fireEvent(screen.getByTestId('ai-feature-source-detail'), 'layout');
      await fireEvent.press(
        await screen.findByTestId(
          'rag-conversation-message-2-report-individual-member-0',
        ),
      );
      expect(showDetail).not.toHaveBeenCalled();

      follow.mockClear();
      move.mockClear();
      if (!scrollToTop) {
        await fireEvent(history, 'scrollBeginDrag', position(156));
        if (gesture === 'momentum') {
          await fireEvent.scroll(history, position(170));
          await fireEvent(history, 'scrollEndDrag', position(170));
          await fireEvent(history, 'momentumScrollBegin', position(170));
        }
        await fireEvent.scroll(history, position(186));
      }
      await act(() => sheet.props.onDismiss());
      await waitFor(() => expect(showDetail).toHaveBeenCalledWith(reference));
      if (scrollToTop) {
        await fireEvent.scroll(history, position(0));
        await fireEvent(history, 'scrollToTop', position(0));
      } else {
        // UIKit may still publish an offset measured with the sheet's geometry
        // before the native gesture's terminal event reports its final offset.
        await fireEvent.scroll(
          history,
          gesture === 'drag'
            ? position(156, 480, 770)
            : position(200, 480, 680),
        );
        const finish =
          gesture === 'drag' ? 'scrollEndDrag' : 'momentumScrollEnd';
        await fireEvent(history, finish, position(186));
      }
      // Closing can deliver either the old bottom at the current size or a
      // transient bottom from another viewport size after the gesture settles.
      await fireEvent.scroll(
        history,
        geometry === 'same size' ? position(600) : position(500, 500),
      );
      const jumpAfterStaleFrame = screen.queryByTestId(
        'conversation-jump-latest',
      );
      await fireEvent(history, 'contentSizeChange', 300, 1050);

      expect(write.mock.calls.at(-1)?.[2]).toMatchObject(
        scrollToTop
          ? { offset: 0, bottom: false }
          : {
              turnId: 'synthetic-earlier-answer',
              role: 'user',
              offset: 66,
              bottom: false,
            },
      );
      expect(follow).not.toHaveBeenCalled();
      expect(move).not.toHaveBeenCalled();
      expect(screen.getByTestId('conversation-reading-row-1')).toBe(row);
      expect(jumpAfterStaleFrame).toBeVisible();

      if (geometry === 'remeasured') {
        // A real resize can clamp offset 186 to the new maximum of 150.
        await fireEvent.scroll(history, position(150, 400, 550));
        expect(screen.queryByTestId('conversation-jump-latest')).toBeNull();
        await fireEvent(history, 'contentSizeChange', 300, 1050);
        expect(screen.getByTestId('conversation-jump-latest')).toBeVisible();
        expect(follow).not.toHaveBeenCalled();
      }

      // A later real drag to the bottom still hands following back to the reader.
      const bottom = position(650, 400, 1050);
      const settledOffset = scrollToTop ? 0 : 186;
      await fireEvent(
        history,
        'scrollBeginDrag',
        position(settledOffset, 400, 1050),
      );
      await fireEvent.scroll(history, bottom);
      await fireEvent(history, 'scrollEndDrag', bottom);
      expect(screen.queryByTestId('conversation-jump-latest')).toBeNull();
      await fireEvent(history, 'contentSizeChange', 300, 1100);
      expect(follow).toHaveBeenCalledTimes(1);
    } finally {
      await view.unmount();
      jest.useRealTimers();
      jest.restoreAllMocks();
      AppState.currentState = priorPhase;
      Platform.OS = priorPlatform;
    }
  },
);
