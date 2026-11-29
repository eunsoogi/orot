import { act, render, screen, waitFor } from '@testing-library/react-native';
import { NavigationContext } from '@react-navigation/native';
import type { ContextType } from 'react';
import { AppState } from 'react-native';
import { OverviewMetrics } from './OverviewMetrics';
import { resultFor, setup } from './testSupport/overviewWorkoutCardHarness';

jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

test('the remounted Overview heart panel is pending while the current foreground admission has not happened', async () => {
  const lane = await setup();
  const oldPhase = AppState.currentState;
  AppState.currentState = 'active';
  try {
    const nav = {
      isFocused: () => true,
      addListener: () => () => {},
    } as unknown as NonNullable<ContextType<typeof NavigationContext>>;
    const panel = () => (
      <NavigationContext.Provider value={nav}>
        <OverviewMetrics />
      </NavigationContext.Provider>
    );
    const first = await render(panel());
    const result = () =>
      screen.getByTestId('overview-workout-heart-rate-result');
    await waitFor(() => expect(result()).toHaveTextContent('120 BPM'));
    await first.unmount();
    await act(() => {
      AppState.currentState = 'inactive';
      lane.transition('inactive');
    });
    const second = await render(panel());
    expect(
      screen.queryByTestId('overview-workout-heart-rate-result'),
    ).toBeNull();
    expect(
      screen.getByTestId('overview-widget-skeleton-workoutHeartRate', {
        includeHiddenElements: true,
      }),
    ).toBeTruthy();
    expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
    lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(async request => ({
      ...resultFor(request),
      mean: 121,
    }));
    await act(() => {
      AppState.currentState = 'active';
      lane.transition('active');
    });
    await waitFor(() => expect(result()).toHaveTextContent('121 BPM'));
    expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2);
    expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
    await second.unmount();
  } finally {
    AppState.currentState = oldPhase;
    lane.close();
  }
});
