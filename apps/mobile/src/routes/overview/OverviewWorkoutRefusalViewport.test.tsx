import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, ScrollView } from 'react-native';
import { NavigationRouteScrollView } from '../../navigation/NavigationRouteScrollView';
import { ConversationOverviewVisibility } from '../../ragConversation/ConversationOverviewContent';
import { readIsolatedOverview } from '../../storage/secureDatabase';
import { OverviewMetrics } from './OverviewMetrics';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import { resultFor, setup } from './testSupport/overviewWorkoutCardHarness';

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));
jest.mock('../../storage/secureDatabase', () => ({
  readIsolatedOverview: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

const panel = (active: boolean) => (
  <ConversationOverviewVisibility.Provider value={active}>
    <OverviewMetrics />
  </ConversationOverviewVisibility.Provider>
);

test.each(['same', 'lock', 'new-gesture'] as const)(
  'terminal workout keeps only the settled foreground viewport [%s]',
  async scenario => {
    const lane = await setup();
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const app = captureOverviewAppState();
    const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo');
    const ordinary = jest.mocked(readIsolatedOverview);
    ordinary.mockImplementation(async (_date, _signal, publish) => {
      publish({
        selection: ['heartRate'],
        chart: { metrics: {}, quantityTruncated: false },
      });
      return 'published';
    });
    lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(async q => ({
      ...resultFor(q),
      status: 'unavailable',
    }));
    const view = await render(
      <NavigationRouteScrollView>{panel(true)}</NavigationRouteScrollView>,
    );
    try {
      expect(
        await screen.findByTestId('overview-workout-heart-rate-result'),
      ).toHaveTextContent('운동 기록에 접근할 수 없어요.');
      await act(async () => {});
      const viewport = screen.getByTestId('navigation-route-scroll');
      const at = async (y: number) =>
        await fireEvent.scroll(viewport, {
          nativeEvent: { contentOffset: { x: 0, y } },
        });
      await at(640);
      await act(async () => {
        app.move('inactive');
        lane.transition('inactive');
      });
      // UIKit can clamp the offset while the route is not the presented scene.
      await at(318);
      await act(async () => {
        app.move('background');
        lane.transition('background');
      });
      if (scenario === 'lock') await act(async () => lane.revoke());
      await act(async () => {
        app.move('active');
        lane.transition('active');
        if (scenario === 'new-gesture')
          await fireEvent(viewport, 'scrollBeginDrag');
      });
      if (scenario !== 'new-gesture')
        await waitFor(() =>
          expect(scrollTo).toHaveBeenCalledWith({
            x: 0,
            y: 640,
            animated: false,
          }),
        );
      await act(async () => {
        await new Promise<void>(resolve =>
          requestAnimationFrame(() => resolve()),
        );
      });
      expect(scrollTo).toHaveBeenCalledTimes(
        scenario === 'new-gesture' ? 0 : 1,
      );
      expect(ordinary).toHaveBeenCalledTimes(1);
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
    } finally {
      scrollTo.mockRestore();
      await view.unmount();
      app.restore();
      AppState.currentState = phase;
      await lane.close();
    }
  },
);
